import 'server-only';

import { getSessionContext, type ProfileContext } from '@/lib/auth/guards';
import { siteUrl } from '@/lib/auth/site-url';
import { enqueueEmail } from '@/lib/email';
import { closeMeeting, isAutoMeetEnabled } from '@/lib/google/meet';
import { createClient } from '@/lib/supabase/server';
import { createClient as createServiceClient } from '@/lib/supabase/service';
import type { SessionNoticeKind } from '@/lib/validation/email';
import {
  SESSION_DURATIONS,
  type SessionDuration,
  timeRangeSchema,
  WEEKDAYS,
  type WeeklyAvailability,
} from '@/lib/validation/mindsetter';

import { type DurationPrices, pickDurationPrices } from './prices';
import { ACTIVE_SESSION_STATUSES, safeMeetingHref, SESSION_RULES } from './rules';
import { type BusyRange, canonicalTimeZone, isValidTimeZone } from './slots';

/**
 * Server side of FREE 1:1 sessions, step 1 (`docs/sessions-step1.md`): who may book, what a
 * Mindsetter offers, what time is taken, and the emails. Writes to `sessions` happen only in the
 * Server Actions, through the service role — the table has no client write policy at all.
 */

/** Who may send a request (TEMPORARY rule until the client decides — see `SESSION_RULES`). */
export type BookingEligibility =
  | { status: 'ok'; userId: string }
  | { status: 'signin' }
  | { status: 'profile'; userId: string }
  | { status: 'restricted'; userId: string };

/**
 * The account can't use sessions: blocked by the team, or past the 14-day verification limit while
 * that limit is on (`SESSION_RULES.enforceVerificationDeadline`).
 */
export function isSessionAccessRestricted(
  profile: Pick<ProfileContext, 'is_blocked' | 'access_restricted'>,
): boolean {
  return (
    profile.is_blocked || (SESSION_RULES.enforceVerificationDeadline && profile.access_restricted)
  );
}

/**
 * Signed in, Member profile finished (`onboarding_step >= 3`, the app's MEMBER_COMPLETE), not
 * restricted (`isSessionAccessRestricted`). The spec says "Verified Member only"; the client
 * hasn't confirmed that for free sessions, so verification is not required yet.
 */
export async function getBookingEligibility(): Promise<BookingEligibility> {
  const session = await getSessionContext();
  if (!session?.profile) return { status: 'signin' };
  const userId = session.user.id;
  if (isSessionAccessRestricted(session.profile)) {
    return { status: 'restricted', userId };
  }
  const supabase = await createClient();
  const { data } = await supabase
    .from('profiles')
    .select('onboarding_step')
    .eq('id', userId)
    .maybeSingle();
  if ((data?.onboarding_step ?? 0) < 3) return { status: 'profile', userId };
  return { status: 'ok', userId };
}

/** The stored weekly schedule, rebuilt key by key; anything malformed is dropped, not trusted. */
export function normalizeWeekly(value: unknown): WeeklyAvailability {
  const record =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  return Object.fromEntries(
    WEEKDAYS.map((day) => {
      const ranges = Array.isArray(record[day]) ? (record[day] as unknown[]) : [];
      return [
        day,
        ranges.flatMap((range) => {
          const parsed = timeRangeSchema.safeParse(range);
          return parsed.success ? [parsed.data] : [];
        }),
      ];
    }),
  ) as WeeklyAvailability;
}

export type BookableMindsetter = {
  id: string;
  username: string;
  name: string;
  avatarUrl: string | null;
  timeZone: string;
  description: string | null;
  durations: SessionDuration[];
  prices: DurationPrices;
  topics: string[];
  weekly: WeeklyAvailability;
};

/**
 * A Mindsetter whose page is public and who takes FREE requests right now, or `null`. Read with
 * the visitor's own client: a published Mindsetter's profile and session settings are public.
 * Paid sessions are not bookable in step 1.
 */
export async function loadBookableMindsetter(username: string): Promise<BookableMindsetter | null> {
  const supabase = await createClient();
  const { data: profile } = await supabase
    .from('profiles')
    .select('id, username, full_name, last_name, avatar_url, account_type, is_blocked')
    .eq('username', username)
    .eq('account_type', 'mindsetter')
    .eq('is_blocked', false)
    .maybeSingle();
  if (!profile) return null;
  const { data: settings } = await supabase
    .from('session_settings')
    .select(
      'accepts_bookings, session_type, description, durations, duration_prices, topics, timezone, weekly_availability',
    )
    .eq('mindsetter_id', profile.id)
    .maybeSingle();
  if (!settings || !settings.accepts_bookings || settings.session_type !== 'free') return null;

  // In the platform's own order, shortest first.
  const durations = SESSION_DURATIONS.filter((minutes) =>
    ((settings.durations ?? []) as number[]).includes(minutes),
  );
  const weekly = normalizeWeekly(settings.weekly_availability);
  const hasHours = WEEKDAYS.some((day) => weekly[day].length > 0);
  if (durations.length === 0 || !hasHours) return null;

  return {
    id: profile.id,
    username: profile.username,
    name:
      [profile.full_name, profile.last_name].filter(Boolean).join(' ').trim() || profile.username,
    avatarUrl: profile.avatar_url,
    timeZone: isValidTimeZone(settings.timezone) ? canonicalTimeZone(settings.timezone) : 'UTC',
    description: settings.description?.trim() || null,
    durations,
    prices: pickDurationPrices(settings.duration_prices, durations),
    topics: ((settings.topics ?? []) as string[]).filter(
      (topic: string) => topic.trim().length > 0,
    ),
    weekly,
  };
}

/**
 * Time that can't be offered: the Mindsetter's open requests and sessions (database function —
 * only the times, never who or why), plus the viewer's own, so nobody books two things at once.
 */
export async function loadBusyRanges(
  mindsetterId: string,
  viewerId: string | null,
  now = new Date(),
): Promise<BusyRange[]> {
  const supabase = await createClient();
  const to = new Date(now.getTime() + (SESSION_RULES.bookingWindowDays + 2) * 86_400_000);
  const { data: theirs, error } = await supabase.rpc('session_busy_ranges', {
    p_mindsetter: mindsetterId,
    p_from: now.toISOString(),
    p_to: to.toISOString(),
  });
  if (error) console.error('[sessions] busy ranges failed:', error.message);
  const busy: BusyRange[] = ((theirs ?? []) as { starts_at: string; ends_at: string }[]).map(
    (row) => ({
      startsAt: row.starts_at,
      endsAt: row.ends_at,
    }),
  );
  if (viewerId) {
    const { data: mine } = await supabase
      .from('sessions')
      .select('starts_at, ends_at')
      .or(`booker_id.eq.${viewerId},mindsetter_id.eq.${viewerId}`)
      .in('status', [...ACTIVE_SESSION_STATUSES])
      .gte('ends_at', now.toISOString())
      .lte('starts_at', to.toISOString());
    for (const row of mine ?? []) {
      if (row.starts_at && row.ends_at) busy.push({ startsAt: row.starts_at, endsAt: row.ends_at });
    }
  }
  return busy;
}

/**
 * Whether the viewer already has an unanswered request to this Mindsetter (one open request per
 * pair — `SESSION_RULES.maxOpenRequestsPerMindsetter`). Read through the viewer's own session.
 */
export async function hasOpenRequestTo(mindsetterId: string, viewerId: string): Promise<boolean> {
  const supabase = await createClient();
  const { count } = await supabase
    .from('sessions')
    .select('id', { count: 'exact', head: true })
    .eq('booker_id', viewerId)
    .eq('mindsetter_id', mindsetterId)
    .eq('status', 'requested')
    .gt('expires_at', new Date().toISOString());
  return (count ?? 0) > 0;
}

/** "Tue, 8 Dec 2026, 18:00 (Europe/Kyiv)" — the session time as one person sees it. */
export function formatSessionWhen(instant: Date, timeZone: string, locale = 'en'): string {
  const zone = isValidTimeZone(timeZone) ? canonicalTimeZone(timeZone) : 'UTC';
  const label = new Intl.DateTimeFormat(locale === 'es' ? 'es-ES' : 'en-GB', {
    timeZone: zone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(instant);
  return `${label} (${zone.replace(/_/g, ' ')})`;
}

export type SessionRow = {
  id: string;
  mindsetter_id: string;
  booker_id: string;
  starts_at: string;
  ends_at: string;
  duration_min: number;
  topic: string | null;
  request_message: string | null;
  booker_timezone: string | null;
  meet_url: string | null;
};

type Person = { email: string | null; name: string | null; timeZone: string };

/** Email + display name of an account (service role — `auth.users` isn't readable otherwise). */
async function loadPerson(userId: string, fallbackZone: string | null): Promise<Person> {
  const service = createServiceClient();
  const [{ data: auth }, { data: profile }, { data: settings }] = await Promise.all([
    service.auth.admin.getUserById(userId),
    service
      .from('profiles')
      .select('full_name, last_name, username, timezone')
      .eq('id', userId)
      .maybeSingle(),
    service.from('session_settings').select('timezone').eq('mindsetter_id', userId).maybeSingle(),
  ]);
  const name =
    [profile?.full_name, profile?.last_name].filter(Boolean).join(' ').trim() ||
    profile?.username ||
    null;
  const zone = isValidTimeZone(fallbackZone)
    ? fallbackZone
    : isValidTimeZone(settings?.timezone)
      ? settings.timezone
      : isValidTimeZone(profile?.timezone)
        ? profile.timezone
        : 'UTC';
  return { email: auth?.user?.email ?? null, name, timeZone: zone };
}

/**
 * Dedup keys of a session's queued emails (reminders + the "how did it go?" follow-up), so
 * cancelling or moving the session can withdraw them. They carry the start time: the email queue
 * never reuses a key (withdrawn rows keep theirs), so after a time change the new reminders need
 * new keys. The step-1 keys without a time are listed too, so older rows are withdrawn as well.
 */
export function reminderKeys(sessionId: string, startsAt: string): string[] {
  const version = Math.floor(new Date(startsAt).getTime() / 1000);
  return ['booker', 'mindsetter'].flatMap((who) => [
    `session:${sessionId}:reminder_24h:${who}`,
    `session:${sessionId}:reminder_1h:${who}`,
    `session:${sessionId}:reminder_24h:${who}:${version}`,
    `session:${sessionId}:reminder_1h:${who}:${version}`,
    `session:${sessionId}:follow_up:${who}:${version}`,
  ]);
}

/**
 * Queue one `session_notice` email to one side of a session. Best-effort: a failed email never
 * undoes the booking change that caused it (it is logged).
 */
export async function notifySession(
  kind: SessionNoticeKind,
  session: SessionRow,
  to: 'booker' | 'mindsetter',
  options: {
    sendAt?: Date;
    dedupKey?: string;
    /** `time_proposed` / `request_time_proposed`: the suggested start (in the recipient's zone). */
    newStartsAt?: string;
    /** `review_received`: stars. */
    rating?: number;
    /** `review_received`: review text; `declined` / `cancelled` / `cancelled_by_admin`: the reason. */
    note?: string;
  } = {},
): Promise<void> {
  try {
    const recipientId = to === 'booker' ? session.booker_id : session.mindsetter_id;
    const otherId = to === 'booker' ? session.mindsetter_id : session.booker_id;
    const [recipient, other] = await Promise.all([
      loadPerson(recipientId, to === 'booker' ? session.booker_timezone : null),
      loadPerson(otherId, null),
    ]);
    if (!recipient.email) return;
    const bookingsTab = to === 'mindsetter' ? 'with-me' : 'mine';
    const actionPath =
      kind === 'declined'
        ? `/mindsetters/${await usernameOf(session.mindsetter_id)}/book`
        : kind === 'request'
          ? '/dashboard/bookings?tab=requests'
          : kind === 'review_received'
            ? `/mindsetters/${await usernameOf(session.mindsetter_id)}`
            : kind === 'time_proposed' || kind === 'request_time_proposed' || kind === 'follow_up'
              ? `/dashboard/bookings?tab=${bookingsTab}&session=${session.id}`
              : '/dashboard/bookings';
    await enqueueEmail({
      to: recipient.email,
      toName: recipient.name ?? undefined,
      templateKey: 'session_notice',
      locale: 'en',
      props: {
        kind,
        recipientName: recipient.name ?? undefined,
        otherName: other.name ?? 'A Mindsetis member',
        whenLabel: formatSessionWhen(new Date(session.starts_at), recipient.timeZone),
        durationMin: session.duration_min,
        topic: session.topic ?? undefined,
        message: kind === 'request' ? (session.request_message ?? undefined) : undefined,
        meetingUrl:
          (kind === 'accepted' || kind === 'time_accepted' || kind.startsWith('reminder')) &&
          session.meet_url
            ? session.meet_url
            : undefined,
        actionUrl: siteUrl(actionPath),
        newWhenLabel: options.newStartsAt
          ? formatSessionWhen(new Date(options.newStartsAt), recipient.timeZone)
          : undefined,
        rating: options.rating,
        note: options.note || undefined,
      },
      sendAt: options.sendAt,
      dedupKey: options.dedupKey ?? `session:${session.id}:${kind}:${to}`,
    });
  } catch (cause) {
    console.error('[sessions] email failed:', kind, to, cause);
  }
}

// =================================================================================================
// Meeting links (automatic Google Meet — `docs/google-meet.md`)
// =================================================================================================

/**
 * After an accept that made a Google Meet room did not go through (lost a race, failed, or the
 * session was cancelled meanwhile), close that room unless the session really uses it now. Each
 * attempt makes its own room, so a room the session doesn't hold is never handed out again. If the
 * session can't be read, the room is left open — better than closing one that is in use.
 */
export async function releaseAutoMeeting(sessionId: string, meetUrl: string): Promise<void> {
  if (!isAutoMeetEnabled()) return;
  const service = createServiceClient();
  const { data, error } = await service
    .from('sessions')
    .select('status, meet_url')
    .eq('id', sessionId)
    .maybeSingle();
  if (error) return;
  if (data?.meet_url === meetUrl && ['scheduled', 'completed', 'disputed'].includes(data.status)) {
    return;
  }
  await closeMeeting(meetUrl);
}

/**
 * A session was cancelled: close its automatic Google Meet room, so the link stops letting people
 * in. Left open while anything else still uses the same link — another live session, or a
 * Mindsetter who saved it as their own link. Links the app didn't make are never touched.
 */
export async function closeSessionMeeting(meetUrl: string | null, sessionId: string) {
  if (!meetUrl || !isAutoMeetEnabled()) return;
  try {
    const service = createServiceClient();
    const [{ data: others, error: othersError }, { data: saved, error: savedError }] =
      await Promise.all([
        service
          .from('sessions')
          .select('id')
          .eq('meet_url', meetUrl)
          .neq('id', sessionId)
          .in('status', [...ACTIVE_SESSION_STATUSES])
          .limit(1),
        service
          .from('session_meeting_links')
          .select('mindsetter_id')
          .eq('meeting_url', meetUrl)
          .limit(1),
      ]);
    if (othersError || savedError || (others ?? []).length > 0 || (saved ?? []).length > 0) return;
    await closeMeeting(meetUrl);
  } catch (cause) {
    console.error('[sessions] could not close the meeting:', cause);
  }
}

/** The Mindsetter's saved meeting link (service role: also read when the booker acts), or `null`. */
export async function loadDefaultMeetingLink(mindsetterId: string): Promise<string | null> {
  const service = createServiceClient();
  const { data } = await service
    .from('session_meeting_links')
    .select('meeting_url')
    .eq('mindsetter_id', mindsetterId)
    .maybeSingle();
  return safeMeetingHref(data?.meeting_url ?? null);
}

async function usernameOf(userId: string): Promise<string> {
  const service = createServiceClient();
  const { data } = await service.from('profiles').select('username').eq('id', userId).maybeSingle();
  return data?.username ?? '';
}

/**
 * Queue both sides' 24 h and 1 h reminders and the "how did it go?" follow-up (after the end) for
 * an accepted session; the ones already in the past are skipped. Keys as in `reminderKeys`.
 */
export async function scheduleReminders(session: SessionRow): Promise<void> {
  const start = new Date(session.starts_at).getTime();
  const end = new Date(session.ends_at).getTime();
  const version = Math.floor(start / 1000);
  const plan: { kind: SessionNoticeKind; at: number }[] = [
    { kind: 'reminder_24h', at: start - 24 * 3_600_000 },
    { kind: 'reminder_1h', at: start - 3_600_000 },
    { kind: 'follow_up', at: end + SESSION_RULES.followUpDelayMinutes * 60_000 },
  ];
  for (const { kind, at } of plan) {
    if (at <= Date.now()) continue;
    for (const who of ['booker', 'mindsetter'] as const) {
      await notifySession(kind, session, who, {
        sendAt: new Date(at),
        dedupKey: `session:${session.id}:${kind}:${who}:${version}`,
      });
    }
  }
}
