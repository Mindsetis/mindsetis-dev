'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';

import { createAction } from '@/lib/api';
import { ActionError } from '@/lib/api/errors';
import { getSessionContext, requireActiveUser, requireUser } from '@/lib/auth/guards';
import { cancelQueuedEmails } from '@/lib/email';
import { notifyTeam } from '@/lib/email/team';
import { createOpenMeeting, isAutoMeetEnabled } from '@/lib/google/meet';
import {
  markSessionNotificationsRead,
  notifyAdmins,
  notifySessionInApp,
} from '@/lib/notifications/server';
import { assertWithinRateLimit } from '@/lib/rate-limit';
import {
  proposalExpiresAt,
  requestExpiresAt,
  SESSION_RULES,
  withinDaysAfterEnd,
} from '@/lib/sessions/rules';
import {
  closeSessionMeeting,
  formatSessionWhen,
  isSessionAccessRestricted,
  loadDefaultMeetingLink,
  normalizeWeekly,
  notifySession,
  releaseAutoMeeting,
  reminderKeys,
  scheduleReminders,
  type SessionRow,
} from '@/lib/sessions/server';
import { canonicalTimeZone, isSlotAvailable, isValidTimeZone } from '@/lib/sessions/slots';
import { createClient } from '@/lib/supabase/server';
import { createClient as createServiceClient } from '@/lib/supabase/service';
import { vmsg } from '@/lib/validation/messages';
import {
  acceptSessionSchema,
  cancelSessionSchema,
  declineSessionSchema,
  meetingLinkSchema,
  proposalIdSchema,
  proposeTimeSchema,
  reportSessionSchema,
  respondToProposalSchema,
  reviewSessionSchema,
  sessionIdSchema,
} from '@/lib/validation/sessions';

/**
 * Cabinet → Bookings actions for FREE 1:1 sessions (`docs/sessions-step1.md`,
 * `docs/sessions-step2.md`). Each one re-reads the session, checks that the caller is the right
 * side of it and that the status still allows the change, then writes with the service role
 * (`sessions` and the step-2 tables have no client write policy). The status filter is repeated in
 * the UPDATE itself, so two clicks / two tabs can't both win.
 */

const SESSION_COLUMNS =
  'id, mindsetter_id, booker_id, starts_at, ends_at, duration_min, topic, request_message, booker_timezone, meet_url, status, expires_at, session_type, reschedule_count, booker_confirmed_at, mindsetter_confirmed_at, created_at';

type LoadedSession = SessionRow & {
  status: string;
  expires_at: string | null;
  session_type: string;
  reschedule_count: number;
  booker_confirmed_at: string | null;
  mindsetter_confirmed_at: string | null;
  created_at: string | null;
};

const HOUR = 3_600_000;

async function loadSession(sessionId: string): Promise<LoadedSession> {
  const service = createServiceClient();
  const { data, error } = await service
    .from('sessions')
    .select(SESSION_COLUMNS)
    .eq('id', sessionId)
    .maybeSingle();
  if (error) throw new ActionError('internal_error', 'Could not load the session.');
  if (!data) throw new ActionError('not_found', 'Session not found.');
  return data as LoadedSession;
}

function revalidateBookings() {
  revalidatePath('/[locale]/dashboard/bookings', 'page');
}

/** The caller may act on sessions only while their own account is in good standing. */
async function assertActiveAccount(message = 'Your account can’t do this right now.') {
  const context = await getSessionContext();
  if (!context?.profile || isSessionAccessRestricted(context.profile)) {
    throw new ActionError('forbidden', message);
  }
}

/**
 * The caller's reason, for the other person's email. A blocked account may still decline or cancel,
 * but its text isn't sent out from the Mindsetis address (security review 22.12.2026).
 */
async function noteForLetter(reason: string | undefined): Promise<string | undefined> {
  if (!reason) return undefined;
  const context = await getSessionContext();
  return context?.profile && !context.profile.is_blocked ? reason : undefined;
}

/** Which side of the session the caller is on (or `forbidden`). */
function sideOf(session: LoadedSession, userId: string): 'booker' | 'mindsetter' {
  if (session.booker_id === userId) return 'booker';
  if (session.mindsetter_id === userId) return 'mindsetter';
  throw new ActionError('forbidden', 'Not your session.');
}

function otherSide(side: 'booker' | 'mindsetter'): 'booker' | 'mindsetter' {
  return side === 'booker' ? 'mindsetter' : 'booker';
}

function idOf(session: SessionRow, side: 'booker' | 'mindsetter'): string {
  return side === 'booker' ? session.booker_id : session.mindsetter_id;
}

/** A session whose time has passed and that wasn't called off (the tick may lag 10 minutes). */
function hasTakenPlaceWindow(session: LoadedSession): boolean {
  if (session.session_type !== 'free') return false;
  if (new Date(session.ends_at).getTime() > Date.now()) return false;
  return ['scheduled', 'completed', 'disputed'].includes(session.status);
}

/**
 * The "how did it go?" email is pointless once that side has answered (confirmed, reviewed or
 * reported) — take it out of the queue (code review 01.12.2026, L3).
 */
async function dropFollowUp(session: SessionRow, sides: ('booker' | 'mindsetter')[]) {
  const version = Math.floor(new Date(session.starts_at).getTime() / 1000);
  await cancelQueuedEmails(sides.map((who) => `session:${session.id}:follow_up:${who}:${version}`));
}

/** Withdraw a session's open time proposal (it was answered, cancelled or superseded). */
async function withdrawPendingProposals(sessionId: string) {
  const service = createServiceClient();
  const { error } = await service
    .from('session_time_proposals')
    .update({ status: 'withdrawn', responded_at: new Date().toISOString() })
    .eq('session_id', sessionId)
    .eq('status', 'pending');
  if (error) console.error('[sessions] withdraw proposals failed:', error.message);
}

/** Someone on the other side of the time (as Mindsetter or as booker), other than this session. */
async function findClash(userIds: string[], startsAt: string, endsAt: string, exceptId: string) {
  const service = createServiceClient();
  const ids = userIds.join(',');
  const { data } = await service
    .from('sessions')
    .select('id')
    .or(`booker_id.in.(${ids}),mindsetter_id.in.(${ids})`)
    .in('status', ['requested', 'scheduled'])
    .neq('id', exceptId)
    .lt('starts_at', endsAt)
    .gt('ends_at', startsAt)
    .limit(1);
  return (data ?? []).length > 0;
}

// =================================================================================================
// Step 1: accept / decline / cancel / default link
// =================================================================================================

/** Mindsetter accepts a request: it becomes a scheduled session with a meeting link. */
export const acceptSessionRequest = createAction(
  acceptSessionSchema,
  async ({ sessionId, meetingUrl, saveAsDefault }) => {
    const user = await requireUser();
    const session = await loadSession(sessionId);
    if (session.mindsetter_id !== user.id) throw new ActionError('forbidden', 'Not your request.');
    const now = Date.now();
    const expired =
      (session.expires_at && new Date(session.expires_at).getTime() <= now) ||
      new Date(session.starts_at).getTime() <= now;
    if (session.status !== 'requested' || expired) {
      throw new ActionError('conflict', 'This request can no longer be accepted.');
    }
    await assertActiveAccount('Your account can’t accept sessions right now.');

    const service = createServiceClient();
    // The booker may have been blocked since sending the request; and a Mindsetter who also
    // books other people's sessions mustn't end up in two at once (the database only guards each
    // role on its own — security review 01.12.2026).
    const [{ data: booker }, { data: clash }] = await Promise.all([
      service.from('profiles').select('is_blocked').eq('id', session.booker_id).maybeSingle(),
      service
        .from('sessions')
        .select('id')
        .eq('booker_id', user.id)
        .in('status', ['requested', 'scheduled'])
        .lt('starts_at', session.ends_at)
        .gt('ends_at', session.starts_at)
        .limit(1),
    ]);
    if (!booker || booker.is_blocked) {
      throw new ActionError('conflict', 'This request can no longer be accepted.');
    }
    if ((clash ?? []).length > 0) {
      throw new ActionError('conflict', 'You already have a session booked at this time.');
    }

    // The meeting link (`docs/google-meet.md`): the Mindsetter's own if they typed one; else an
    // automatic Google Meet link where this environment is connected to Google; if Google
    // failed, their saved link; with none of these the dialog asks for a link.
    const autoMeet = isAutoMeetEnabled();
    let link = meetingUrl ?? null;
    let madeMeeting: string | null = null;
    if (!link && autoMeet) {
      madeMeeting = await createOpenMeeting();
      link = madeMeeting ?? (await loadDefaultMeetingLink(user.id));
    }
    if (!link) {
      throw new ActionError('validation_error', 'Add the meeting link for this session.', {
        meetingUrl: [vmsg(autoMeet ? 'meetingAutoFailed' : 'meetingUrlInvalid')],
      });
    }

    const { data, error } = await service
      .from('sessions')
      .update({ status: 'scheduled', meet_url: link, responded_at: new Date().toISOString() })
      .eq('id', sessionId)
      .eq('status', 'requested')
      .select('id')
      .maybeSingle();
    if (error || !data) {
      // Lost a race (or failed): close the room we just made unless the session holds it.
      if (madeMeeting) await releaseAutoMeeting(sessionId, madeMeeting);
      if (error) throw new ActionError('internal_error', 'Could not accept the request.');
      throw new ActionError('conflict', 'This request can no longer be accepted.');
    }
    // Accepting the asked-for time answers any other time the Mindsetter had suggested.
    await withdrawPendingProposals(sessionId);

    if (saveAsDefault && meetingUrl) await saveDefaultLink(user.id, meetingUrl);

    const accepted = { ...session, meet_url: link };
    await notifySession('accepted', accepted, 'booker');
    await notifySessionInApp(
      'session_accepted',
      sessionId,
      session.booker_id,
      {},
      `session_accepted:${sessionId}`,
    );
    await scheduleReminders(accepted);
    // If the session was cancelled while we were queueing, take the reminders back out
    // (accept/cancel race — security review 01.12.2026).
    const { data: after } = await service
      .from('sessions')
      .select('status')
      .eq('id', sessionId)
      .maybeSingle();
    if (after?.status !== 'scheduled') {
      await cancelQueuedEmails(reminderKeys(sessionId, session.starts_at));
      if (madeMeeting) await releaseAutoMeeting(sessionId, madeMeeting);
    }
    await markSessionNotificationsRead(user.id, sessionId);
    revalidateBookings();
    return { status: 'scheduled' as const };
  },
  { rateLimit: { key: 'sessions:respond', limit: 60, window: '10 m' } },
);

async function saveDefaultLink(userId: string, meetingUrl: string) {
  // Through the Mindsetter's own session: RLS lets them write only their own row.
  const supabase = await createClient();
  const { error } = await supabase
    .from('session_meeting_links')
    .upsert({ mindsetter_id: userId, meeting_url: meetingUrl }, { onConflict: 'mindsetter_id' });
  if (error) console.error('[sessions] save default link failed:', error.message);
}

/** Mindsetter declines a request. */
export const declineSessionRequest = createAction(
  declineSessionSchema,
  async ({ sessionId, reason }) => {
    const user = await requireUser();
    const session = await loadSession(sessionId);
    if (session.mindsetter_id !== user.id) throw new ActionError('forbidden', 'Not your request.');
    if (session.status !== 'requested') {
      throw new ActionError('conflict', 'This request was already answered.');
    }
    const service = createServiceClient();
    const { data, error } = await service
      .from('sessions')
      .update({
        status: 'declined',
        responded_at: new Date().toISOString(),
        cancel_reason: reason || null,
      })
      .eq('id', sessionId)
      .eq('status', 'requested')
      .select('id')
      .maybeSingle();
    if (error) throw new ActionError('internal_error', 'Could not decline the request.');
    if (!data) throw new ActionError('conflict', 'This request was already answered.');
    await withdrawPendingProposals(sessionId);
    await notifySession('declined', session, 'booker', { note: await noteForLetter(reason) });
    await notifySessionInApp(
      'session_declined',
      sessionId,
      session.booker_id,
      {},
      `session_declined:${sessionId}`,
    );
    await markSessionNotificationsRead(user.id, sessionId);
    revalidateBookings();
    return { status: 'declined' as const };
  },
  { rateLimit: { key: 'sessions:respond', limit: 60, window: '10 m' } },
);

/**
 * Either side cancels a request or a scheduled session before it starts. Free sessions: no
 * conditions. Queued reminders are withdrawn; the other side gets an email and a notification.
 */
export const cancelSession = createAction(
  cancelSessionSchema,
  async ({ sessionId, reason }) => {
    const user = await requireUser();
    const session = await loadSession(sessionId);
    const side = sideOf(session, user.id);
    if (!['requested', 'scheduled'].includes(session.status)) {
      throw new ActionError('conflict', 'This session can no longer be cancelled.');
    }
    if (new Date(session.starts_at).getTime() <= Date.now()) {
      throw new ActionError('conflict', 'This session has already started.');
    }
    const service = createServiceClient();
    // Cancel only if the meeting link is still the one we read, so we close the right Meet room:
    // an accept landing in between gives the session its new link — read it and try once more
    // (code review 07.12.2026, M2).
    const cancelRow = (meetUrl: string | null) => {
      const query = service
        .from('sessions')
        .update({
          status: 'cancelled',
          cancelled_at: new Date().toISOString(),
          cancelled_by: user.id,
          cancel_reason: reason || null,
          // A cancelled session has no meeting any more.
          meet_url: null,
        })
        .eq('id', sessionId)
        .in('status', ['requested', 'scheduled']);
      return (meetUrl ? query.eq('meet_url', meetUrl) : query.is('meet_url', null))
        .select('id, starts_at')
        .maybeSingle();
    };
    let meetUrl = session.meet_url;
    let { data, error } = await cancelRow(meetUrl);
    if (!error && !data) {
      const { data: now } = await service
        .from('sessions')
        .select('status, meet_url')
        .eq('id', sessionId)
        .maybeSingle();
      if (now && ['requested', 'scheduled'].includes(now.status)) {
        meetUrl = now.meet_url;
        ({ data, error } = await cancelRow(meetUrl));
      }
    }
    if (error) throw new ActionError('internal_error', 'Could not cancel the session.');
    if (!data) throw new ActionError('conflict', 'This session can no longer be cancelled.');

    await withdrawPendingProposals(sessionId);
    // The time may have moved (accepted new time) since we read it: withdraw both versions'
    // reminders (security review 01.12.2026, M4).
    await cancelQueuedEmails([
      ...reminderKeys(sessionId, session.starts_at),
      ...(data.starts_at && data.starts_at !== session.starts_at
        ? reminderKeys(sessionId, data.starts_at)
        : []),
    ]);
    const to = otherSide(side);
    await notifySession('cancelled', session, to, { note: await noteForLetter(reason) });
    await notifySessionInApp(
      'session_cancelled',
      sessionId,
      idOf(session, to),
      {},
      `session_cancelled:${sessionId}`,
    );
    await markSessionNotificationsRead(user.id, sessionId);
    revalidateBookings();
    // Last, so a slow Google never holds up the e-mails (code review 07.12.2026, M1): its
    // automatic Google Meet room (if the app made one) stops letting people in.
    await closeSessionMeeting(meetUrl, sessionId);
    return { status: 'cancelled' as const };
  },
  { rateLimit: { key: 'sessions:cancel', limit: 30, window: '10 m' } },
);

/** Sessions Setup → the Mindsetter's default meeting link (own row only, through RLS). */
export const saveMeetingLink = createAction(
  meetingLinkSchema,
  async ({ meetingUrl }) => {
    const user = await requireActiveUser();
    const supabase = await createClient();
    if (!meetingUrl) {
      const { error } = await supabase
        .from('session_meeting_links')
        .delete()
        .eq('mindsetter_id', user.id);
      if (error) throw new ActionError('internal_error', 'Could not remove the link.');
      return { meetingUrl: '' };
    }
    const { error } = await supabase
      .from('session_meeting_links')
      .upsert({ mindsetter_id: user.id, meeting_url: meetingUrl }, { onConflict: 'mindsetter_id' });
    if (error) throw new ActionError('internal_error', 'Could not save the link.');
    return { meetingUrl };
  },
  { rateLimit: { key: 'sessions:meeting-link', limit: 30, window: '10 m' } },
);

// =================================================================================================
// Step 2: another time ("Change the time" / "Suggest another time")
// =================================================================================================

/**
 * Whether the caller may propose a new time for this session right now (`docs/sessions-step2.md`):
 * either side of a scheduled session at least `rescheduleCutoffHours` before it, within the
 * per-session limits; or the Mindsetter on a request that is still open. Throws `conflict` with a
 * human reason otherwise.
 */
async function assertCanPropose(session: LoadedSession, side: 'booker' | 'mindsetter') {
  if (session.session_type !== 'free') {
    throw new ActionError('conflict', 'This session’s time can’t be changed here.');
  }
  const now = Date.now();
  if (session.status === 'requested') {
    if (side !== 'mindsetter') {
      throw new ActionError('conflict', 'Wait for the Mindsetter’s answer, or cancel the request.');
    }
    const expired =
      (session.expires_at && new Date(session.expires_at).getTime() <= now) ||
      new Date(session.starts_at).getTime() <= now;
    if (expired) throw new ActionError('conflict', 'This request can no longer be answered.');
  } else if (session.status === 'scheduled') {
    if (new Date(session.starts_at).getTime() - now < SESSION_RULES.rescheduleCutoffHours * HOUR) {
      throw new ActionError(
        'conflict',
        `The time can only be changed up to ${SESSION_RULES.rescheduleCutoffHours} hours before the session.`,
      );
    }
    if ((session.reschedule_count ?? 0) >= SESSION_RULES.maxReschedulesPerSession) {
      throw new ActionError('conflict', 'This session’s time has already been changed once.');
    }
  } else {
    throw new ActionError('conflict', 'This session’s time can no longer be changed.');
  }

  const service = createServiceClient();
  const { data: proposals } = await service
    .from('session_time_proposals')
    .select('status')
    .eq('session_id', session.id);
  const list = proposals ?? [];
  if (list.some((p) => p.status === 'pending')) {
    throw new ActionError('conflict', 'A new time is already waiting for an answer.');
  }
  if (list.length >= SESSION_RULES.maxProposalsPerSession) {
    throw new ActionError('rate_limited', 'No more new times can be suggested for this session.');
  }
}

/** The Mindsetter's weekly hours, zone, and the time both people are already busy. */
async function loadRescheduleContext(session: LoadedSession) {
  const service = createServiceClient();
  const { data: settings } = await service
    .from('session_settings')
    .select('timezone, weekly_availability')
    .eq('mindsetter_id', session.mindsetter_id)
    .maybeSingle();
  const timeZone = isValidTimeZone(settings?.timezone)
    ? canonicalTimeZone(settings.timezone)
    : 'UTC';
  const weekly = normalizeWeekly(settings?.weekly_availability);

  // Through the caller's own session: the function answers only a participant of this session.
  const supabase = await createClient();
  const now = new Date();
  const to = new Date(now.getTime() + (SESSION_RULES.bookingWindowDays + 2) * 86_400_000);
  const { data: busyRows, error } = await supabase.rpc('session_reschedule_busy_ranges', {
    p_session: session.id,
    p_from: now.toISOString(),
    p_to: to.toISOString(),
  });
  if (error) console.error('[sessions] reschedule busy ranges failed:', error.message);
  const busy = ((busyRows ?? []) as { starts_at: string; ends_at: string }[]).map((row) => ({
    startsAt: row.starts_at,
    endsAt: row.ends_at,
  }));
  return { timeZone, weekly, busy };
}

/** Data for the "Change the time" dialog: which times can be offered (computed in the browser). */
export const getRescheduleOptions = createAction(
  sessionIdSchema,
  async ({ sessionId }) => {
    const user = await requireUser();
    const session = await loadSession(sessionId);
    const side = sideOf(session, user.id);
    await assertCanPropose(session, side);
    const { timeZone, weekly, busy } = await loadRescheduleContext(session);
    // A link goes with a time suggested on a request — unless the app makes Google Meet links.
    const needsMeetingLink = session.status === 'requested' && !isAutoMeetEnabled();
    let defaultMeetingUrl = '';
    if (needsMeetingLink) {
      const supabase = await createClient();
      const { data } = await supabase
        .from('session_meeting_links')
        .select('meeting_url')
        .eq('mindsetter_id', user.id)
        .maybeSingle();
      defaultMeetingUrl = data?.meeting_url ?? '';
    }
    return {
      weekly,
      timeZone,
      busy,
      durationMin: session.duration_min,
      currentStartsAt: session.starts_at,
      currentEndsAt: session.ends_at,
      needsMeetingLink,
      defaultMeetingUrl,
    };
  },
  { rateLimit: { key: 'sessions:reschedule-options', limit: 60, window: '10 m' } },
);

/** Either side proposes another time; the other side accepts or declines it. */
export const proposeNewTime = createAction(
  proposeTimeSchema,
  async ({ sessionId, startsAt, meetingUrl, saveAsDefault }) => {
    const user = await requireUser();
    const session = await loadSession(sessionId);
    const side = sideOf(session, user.id);
    await assertActiveAccount();
    await assertCanPropose(session, side);
    await assertWithinRateLimit(`sessions:propose:user:${user.id}`, { limit: 10, window: '1 h' });
    // No new times for someone who has been blocked since (security review 01.12.2026, L9).
    const { data: otherProfile } = await createServiceClient()
      .from('profiles')
      .select('is_blocked')
      .eq('id', idOf(session, otherSide(side)))
      .maybeSingle();
    if (!otherProfile || otherProfile.is_blocked) {
      throw new ActionError('conflict', 'This session’s time can no longer be changed.');
    }

    const start = new Date(startsAt);
    if (start.getTime() === new Date(session.starts_at).getTime()) {
      throw new ActionError('conflict', 'Pick a time different from the current one.');
    }
    const needsMeetingLink = session.status === 'requested' && !isAutoMeetEnabled();
    if (needsMeetingLink && !meetingUrl) {
      throw new ActionError('validation_error', 'Add the meeting link for this session.', {
        meetingUrl: [vmsg('meetingUrlInvalid')],
      });
    }
    const { timeZone, weekly, busy } = await loadRescheduleContext(session);
    const free = isSlotAvailable({
      weekly,
      timeZone,
      durationMin: session.duration_min,
      busy,
      startsAt: start,
    });
    if (!free) throw new ActionError('conflict', 'That time isn’t available any more.');

    const now = new Date();
    const end = new Date(start.getTime() + session.duration_min * 60_000);
    const expiresAt = proposalExpiresAt(now, new Date(session.starts_at), start);
    const service = createServiceClient();
    const { data: proposal, error } = await service
      .from('session_time_proposals')
      .insert({
        session_id: sessionId,
        proposed_by: user.id,
        starts_at: start.toISOString(),
        ends_at: end.toISOString(),
        meet_url: needsMeetingLink ? meetingUrl : null,
        expires_at: expiresAt.toISOString(),
      })
      .select('id')
      .single();
    if (error) {
      if (error.code === '23505') {
        throw new ActionError('conflict', 'A new time is already waiting for an answer.');
      }
      throw new ActionError('internal_error', 'Could not send the new time.');
    }
    if (session.status === 'requested') {
      // The request stays open while the booker considers the suggested time.
      await service
        .from('sessions')
        .update({ expires_at: expiresAt.toISOString() })
        .eq('id', sessionId)
        .eq('status', 'requested');
      if (needsMeetingLink && saveAsDefault && meetingUrl) {
        await saveDefaultLink(user.id, meetingUrl);
      }
    }

    const to = otherSide(side);
    // On a request an unanswered suggestion closes the whole request, so that letter says so.
    const notice = session.status === 'requested' ? 'request_time_proposed' : 'time_proposed';
    await notifySession(notice, session, to, {
      newStartsAt: start.toISOString(),
      dedupKey: `session:${sessionId}:time_proposed:${proposal.id}`,
    });
    await notifySessionInApp(
      'time_proposed',
      sessionId,
      idOf(session, to),
      { proposedStartsAt: start.toISOString(), proposedEndsAt: end.toISOString() },
      `time_proposed:${proposal.id}`,
    );
    await markSessionNotificationsRead(user.id, sessionId);
    revalidateBookings();
    return { proposalId: proposal.id as string, expiresAt: expiresAt.toISOString() };
  },
  { rateLimit: { key: 'sessions:propose', limit: 10, window: '10 m' } },
);

async function loadPendingProposal(proposalId: string) {
  const service = createServiceClient();
  const { data, error } = await service
    .from('session_time_proposals')
    .select('id, session_id, proposed_by, starts_at, ends_at, meet_url, status, expires_at')
    .eq('id', proposalId)
    .maybeSingle();
  if (error) throw new ActionError('internal_error', 'Could not load the new time.');
  if (!data) throw new ActionError('not_found', 'This new time no longer exists.');
  return data;
}

/** The other side accepts (session moves) or declines (old time stays) a proposed time. */
export const respondToProposal = createAction(
  respondToProposalSchema,
  async ({ proposalId, accept }) => {
    const user = await requireUser();
    const proposal = await loadPendingProposal(proposalId);
    const session = await loadSession(proposal.session_id);
    const side = sideOf(session, user.id);
    if (proposal.proposed_by === user.id) {
      throw new ActionError('forbidden', 'You suggested this time yourself.');
    }
    if (
      proposal.status !== 'pending' ||
      new Date(proposal.expires_at).getTime() <= Date.now() ||
      !['requested', 'scheduled'].includes(session.status)
    ) {
      throw new ActionError('conflict', 'This new time can no longer be answered.');
    }
    await assertWithinRateLimit(`sessions:respond:user:${user.id}`, { limit: 30, window: '1 h' });
    const service = createServiceClient();
    const proposerSide = otherSide(side);
    const nowIso = new Date().toISOString();

    /** The proposal can never be accepted any more: close it, tell the proposer, explain. */
    const lapse = async (message: string): Promise<never> => {
      const { data: closed } = await service
        .from('session_time_proposals')
        .update({ status: 'expired', responded_at: new Date().toISOString() })
        .eq('id', proposalId)
        .in('status', ['pending', 'accepted'])
        .select('id')
        .maybeSingle();
      if (closed) {
        await notifySessionInApp(
          'time_expired',
          session.id,
          proposal.proposed_by,
          { proposedStartsAt: proposal.starts_at, proposedEndsAt: proposal.ends_at },
          `time_expired:${proposalId}`,
        );
      }
      revalidateBookings();
      throw new ActionError('conflict', message);
    };

    if (accept) {
      // Everything that can be checked is checked BEFORE the proposal is claimed, so a refusal
      // never leaves it "accepted" with the session unmoved (security review 01.12.2026, M3).
      await assertActiveAccount();
      const { data: people } = await service
        .from('profiles')
        .select('id, is_blocked')
        .in('id', [session.booker_id, session.mindsetter_id]);
      if ((people ?? []).length < 2 || (people ?? []).some((p) => p.is_blocked)) {
        await lapse('This session can no longer be changed.');
      }
      // The 24 h notice was checked when the time was proposed; the proposal's own deadline
      // (`proposalExpiresAt`) already keeps ≥12 h before it, so only "not in the past" is left
      // (code review 01.12.2026, H1).
      if (new Date(proposal.starts_at).getTime() <= Date.now()) {
        await lapse('That time has passed. The session keeps its current time.');
      }
      if (
        await findClash(
          [session.booker_id, session.mindsetter_id],
          proposal.starts_at,
          proposal.ends_at,
          session.id,
        )
      ) {
        await lapse('That time was taken in the meantime. The session keeps its current time.');
      }
    }

    // Claim the proposal, so a withdraw / second click can't race this answer.
    const { data: claimed } = await service
      .from('session_time_proposals')
      .update({ status: accept ? 'accepted' : 'declined', responded_at: nowIso })
      .eq('id', proposalId)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();
    if (!claimed) throw new ActionError('conflict', 'This new time can no longer be answered.');

    if (!accept) {
      if (session.status === 'requested') {
        // The booker turned down the Mindsetter's alternative: the request is closed as
        // `declined` (`docs/sessions-step2.md`; code review 01.12.2026, M1).
        await service
          .from('sessions')
          .update({ status: 'declined', responded_at: nowIso })
          .eq('id', session.id)
          .eq('status', 'requested');
      }
      await notifySession('time_declined', session, proposerSide, {
        dedupKey: `session:${session.id}:time_declined:${proposalId}`,
      });
      await notifySessionInApp(
        'time_declined',
        session.id,
        proposal.proposed_by,
        { proposedStartsAt: proposal.starts_at, proposedEndsAt: proposal.ends_at },
        `time_declined:${proposalId}`,
      );
      await markSessionNotificationsRead(user.id, session.id);
      revalidateBookings();
      return { accepted: false as const };
    }

    const wasRequest = session.status === 'requested';
    // A request accepted at the Mindsetter's suggested time gets its link now: the one sent with
    // the suggestion, else an automatic Google Meet link, else the Mindsetter's saved link
    // (`docs/google-meet.md`). The booker can't type one, so if all fail it stays without.
    let link = wasRequest ? proposal.meet_url : session.meet_url;
    let madeMeeting: string | null = null;
    if (wasRequest && !link && isAutoMeetEnabled()) {
      madeMeeting = await createOpenMeeting();
      link = madeMeeting ?? (await loadDefaultMeetingLink(session.mindsetter_id));
      if (!link) console.error('[sessions] accepted without a meeting link:', session.id);
    }
    const update = wasRequest
      ? {
          status: 'scheduled',
          starts_at: proposal.starts_at,
          ends_at: proposal.ends_at,
          meet_url: link,
          responded_at: nowIso,
        }
      : {
          starts_at: proposal.starts_at,
          ends_at: proposal.ends_at,
          reschedule_count: (session.reschedule_count ?? 0) + 1,
        };
    const { data: moved, error } = await service
      .from('sessions')
      .update(update)
      .eq('id', session.id)
      .eq('status', session.status)
      .eq('starts_at', session.starts_at)
      .select('id')
      .maybeSingle();
    if (error || !moved) {
      if (madeMeeting) await releaseAutoMeeting(session.id, madeMeeting);
      if (error?.code === '23P01') {
        await lapse('That time was taken in the meantime. The session keeps its current time.');
      }
      await lapse('This session changed in the meantime. Please reload.');
    }

    const updated: SessionRow = {
      ...session,
      starts_at: proposal.starts_at,
      ends_at: proposal.ends_at,
      meet_url: link,
    };
    // A new time keeps the same meeting link: a Meet room has no time of its own.
    if (!wasRequest) await cancelQueuedEmails(reminderKeys(session.id, session.starts_at));
    await scheduleReminders(updated);
    await notifySession('time_accepted', updated, proposerSide, {
      dedupKey: `session:${session.id}:time_accepted:${proposalId}`,
    });
    await notifySessionInApp(
      'time_accepted',
      session.id,
      proposal.proposed_by,
      { proposedStartsAt: proposal.starts_at, proposedEndsAt: proposal.ends_at },
      `time_accepted:${proposalId}`,
    );
    // Cancelled while we were queueing? Take the new reminders back out.
    const { data: after } = await service
      .from('sessions')
      .select('status')
      .eq('id', session.id)
      .maybeSingle();
    if (after?.status !== 'scheduled') {
      await cancelQueuedEmails(reminderKeys(session.id, proposal.starts_at));
      if (madeMeeting) await releaseAutoMeeting(session.id, madeMeeting);
    }
    await markSessionNotificationsRead(user.id, session.id);
    revalidateBookings();
    return { accepted: true as const, startsAt: proposal.starts_at };
  },
  { rateLimit: { key: 'sessions:respond', limit: 60, window: '10 m' } },
);

/** The proposer takes their suggested time back (nothing else changes). */
export const withdrawProposal = createAction(
  proposalIdSchema,
  async ({ proposalId }) => {
    const user = await requireUser();
    const proposal = await loadPendingProposal(proposalId);
    if (proposal.proposed_by !== user.id) {
      throw new ActionError('forbidden', 'Not your suggestion.');
    }
    const service = createServiceClient();
    const { data } = await service
      .from('session_time_proposals')
      .update({ status: 'withdrawn', responded_at: new Date().toISOString() })
      .eq('id', proposalId)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();
    if (!data) throw new ActionError('conflict', 'This new time was already answered.');
    // A suggestion on a request had stretched the request's deadline; put the original back
    // (code review 01.12.2026, L4). If it has passed, the timer closes the request.
    const session = await loadSession(proposal.session_id);
    if (session.status === 'requested' && session.created_at) {
      await service
        .from('sessions')
        .update({
          expires_at: requestExpiresAt(
            new Date(session.created_at),
            new Date(session.starts_at),
          ).toISOString(),
        })
        .eq('id', session.id)
        .eq('status', 'requested');
    }
    await markSessionNotificationsRead(user.id, proposal.session_id);
    revalidateBookings();
    return { withdrawn: true as const };
  },
  { rateLimit: { key: 'sessions:propose', limit: 10, window: '10 m' } },
);

// =================================================================================================
// Step 2: after the session — "it happened", report a problem, review
// =================================================================================================

/** "Yes, it happened" from one side (both → "Confirmed by both"). */
export const confirmSessionHappened = createAction(
  sessionIdSchema,
  async ({ sessionId }) => {
    const user = await requireUser();
    const session = await loadSession(sessionId);
    const side = sideOf(session, user.id);
    if (
      !hasTakenPlaceWindow(session) ||
      session.status === 'disputed' ||
      !withinDaysAfterEnd(session.ends_at, SESSION_RULES.confirmWindowDays)
    ) {
      throw new ActionError('conflict', 'This session can no longer be confirmed.');
    }
    // Only the free-session timestamps: the paid cycle's `confirmed_by_*` flags are left alone
    // (security review 01.12.2026, L4). Idempotent: a second click changes nothing.
    const column = side === 'booker' ? 'booker_confirmed_at' : 'mindsetter_confirmed_at';
    if (session[column]) return { confirmed: true as const };
    const nowIso = new Date().toISOString();
    const update = { [column]: nowIso };
    const service = createServiceClient();
    const { data, error } = await service
      .from('sessions')
      .update(session.status === 'scheduled' ? { ...update, status: 'completed' } : update)
      .eq('id', sessionId)
      .in('status', ['scheduled', 'completed'])
      .is(column, null)
      .select('id')
      .maybeSingle();
    if (error) throw new ActionError('internal_error', 'Could not save your answer.');
    if (!data) {
      const fresh = await loadSession(sessionId);
      if (!fresh[column]) {
        throw new ActionError('conflict', 'This session can no longer be confirmed.');
      }
    }
    await dropFollowUp(session, [side]);
    await markSessionNotificationsRead(user.id, sessionId);
    revalidateBookings();
    return { confirmed: true as const };
  },
  { rateLimit: { key: 'sessions:after', limit: 30, window: '10 m' } },
);

/** "Report a problem": the session goes to the team for a decision (`disputed`). */
export const reportSessionProblem = createAction(
  reportSessionSchema,
  async ({ sessionId, reason, details }) => {
    const user = await requireUser();
    const session = await loadSession(sessionId);
    const side = sideOf(session, user.id);
    if (
      !hasTakenPlaceWindow(session) ||
      !withinDaysAfterEnd(session.ends_at, SESSION_RULES.reportWindowDays)
    ) {
      throw new ActionError('conflict', 'A problem can no longer be reported for this session.');
    }
    await assertWithinRateLimit(`sessions:report:user:${user.id}`, { limit: 5, window: '1 h' });
    const service = createServiceClient();
    const [{ data: me }, { data: existing }] = await Promise.all([
      service.from('profiles').select('is_blocked').eq('id', user.id).maybeSingle(),
      service
        .from('session_reports')
        .select('id')
        .eq('session_id', sessionId)
        .eq('reporter_id', user.id)
        .maybeSingle(),
    ]);
    if (!me || me.is_blocked) throw new ActionError('forbidden', 'Your account can’t do this.');
    if (existing) throw new ActionError('conflict', 'You have already reported this session.');
    // The session goes to review FIRST, so a report can never sit open on a session the team
    // can't resolve (security review 01.12.2026, L3).
    const { data: disputed } = await service
      .from('sessions')
      .update({ status: 'disputed' })
      .eq('id', sessionId)
      .in('status', ['scheduled', 'completed', 'disputed'])
      .select('id')
      .maybeSingle();
    if (!disputed) {
      throw new ActionError('conflict', 'A problem can no longer be reported for this session.');
    }
    const { data: report, error } = await service
      .from('session_reports')
      .insert({ session_id: sessionId, reporter_id: user.id, reason, details: details || null })
      .select('id')
      .single();
    if (error) {
      if (error.code === '23505') {
        throw new ActionError('conflict', 'You have already reported this session.');
      }
      throw new ActionError('internal_error', 'Could not send the report.');
    }

    const { data: reporter } = await service
      .from('profiles')
      .select('full_name, last_name, username')
      .eq('id', user.id)
      .maybeSingle();
    const reporterName =
      [reporter?.full_name, reporter?.last_name].filter(Boolean).join(' ').trim() ||
      reporter?.username ||
      'A member';
    await notifyAdmins(
      'report_received',
      {
        sessionId,
        startsAt: session.starts_at,
        endsAt: session.ends_at,
        durationMin: session.duration_min,
        topic: session.topic,
        reporterName,
        reason,
        asMindsetter: side === 'mindsetter',
      },
      `report_received:${report.id}`,
    );
    // Team letters are English only, whatever language the reporter uses.
    const tReasons = await getTranslations({ locale: 'en', namespace: 'notifications.reasons' });
    await notifyTeam({
      kind: 'session_report',
      rows: [
        {
          label: 'Reported by',
          value: `${reporterName} (${side === 'mindsetter' ? 'Mindsetter' : 'booker'})`,
        },
        { label: 'Reason', value: tReasons(reason) },
        // UTC, like every date in the admin panel this letter opens.
        {
          label: 'Session',
          value: `${formatSessionWhen(new Date(session.starts_at), 'UTC')} · ${session.duration_min} min`,
        },
        { label: 'Topic', value: session.topic },
      ],
      message: details,
      adminPath: `/admin/sessions/${sessionId}`,
      dedupKey: `session-report:${report.id}`,
    });
    await dropFollowUp(session, ['booker', 'mindsetter']);
    await markSessionNotificationsRead(user.id, sessionId);
    revalidateBookings();
    return { reported: true as const };
  },
  { rateLimit: { key: 'sessions:report', limit: 10, window: '10 m' } },
);

/** The booker's review (stars + optional text); also counts as their "it happened". */
export const submitSessionReview = createAction(
  reviewSessionSchema,
  async ({ sessionId, rating, body }) => {
    const user = await requireUser();
    const session = await loadSession(sessionId);
    if (session.booker_id !== user.id) {
      throw new ActionError('forbidden', 'Only the person who booked can review this session.');
    }
    if (
      !hasTakenPlaceWindow(session) ||
      session.status === 'disputed' ||
      !withinDaysAfterEnd(session.ends_at, SESSION_RULES.reviewWindowDays)
    ) {
      throw new ActionError('conflict', 'This session can no longer be reviewed.');
    }
    await assertActiveAccount('Your account can’t leave reviews right now.');
    await assertWithinRateLimit(`sessions:review:user:${user.id}`, { limit: 10, window: '1 h' });
    const service = createServiceClient();
    const { error } = await service.from('session_reviews').insert({
      session_id: sessionId,
      mindsetter_id: session.mindsetter_id,
      author_id: user.id,
      rating,
      body: body || null,
    });
    if (error) {
      if (error.code === '23505') {
        throw new ActionError('conflict', 'You have already reviewed this session.');
      }
      throw new ActionError('internal_error', 'Could not save the review.');
    }
    const nowIso = new Date().toISOString();
    await service
      .from('sessions')
      .update({
        booker_confirmed_at: session.booker_confirmed_at ?? nowIso,
        ...(session.status === 'scheduled' ? { status: 'completed' } : {}),
      })
      .eq('id', sessionId)
      .in('status', ['scheduled', 'completed'])
      .then(({ error: confirmError }) => {
        if (confirmError) console.error('[sessions] review confirm failed:', confirmError.message);
      });

    await notifySession('review_received', session, 'mindsetter', {
      rating,
      note: body,
      dedupKey: `session:${sessionId}:review_received`,
    });
    await notifySessionInApp(
      'review_received',
      sessionId,
      session.mindsetter_id,
      { rating },
      `review_received:${sessionId}`,
    );
    await dropFollowUp(session, ['booker']);
    await markSessionNotificationsRead(user.id, sessionId);
    revalidateBookings();
    revalidatePath('/[locale]/mindsetters/[username]', 'page');
    return { reviewed: true as const };
  },
  { rateLimit: { key: 'sessions:review', limit: 10, window: '10 m' } },
);
