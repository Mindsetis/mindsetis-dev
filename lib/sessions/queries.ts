import 'server-only';

import { cache } from 'react';

import { canonicalTimeZone } from '@/lib/sessions/slots';
import { createClient } from '@/lib/supabase/server';

import {
  type FreeSessionStatus,
  safeMeetingHref,
  SESSION_RULES,
  type SessionReportReason,
  withinDaysAfterEnd,
} from './rules';

/**
 * Cabinet → Bookings reads (FREE 1:1 sessions, step 1). Through the viewer's own session: RLS
 * shows a person only the sessions they are part of. The other side's public profile bits come
 * from `profiles` (readable by signed-in people).
 */

export type BookingCancelledBy = 'me' | 'other' | 'team';

export type BookingItem = {
  id: string;
  status: FreeSessionStatus;
  /** Statuses the database moves on a timer are shown as they really are right now. */
  effectiveStatus: FreeSessionStatus;
  startsAt: string;
  endsAt: string;
  durationMin: number;
  topic: string | null;
  requestMessage: string | null;
  meetUrl: string | null;
  expiresAt: string | null;
  createdAt: string | null;
  /** Who cancelled it: the viewer, the person on the other side, or the Mindsetis team. */
  cancelledBy: BookingCancelledBy;
  cancelReason: string | null;
  bookerTimeZone: string | null;
  /** The person on the other side of this session. */
  other: { id: string; name: string; username: string; avatarUrl: string | null };
  /** `true` when the viewer is the Mindsetter of this session. */
  asMindsetter: boolean;
  /** The Mindsetter answered it with Accept at some point (a cancelled one was a real session). */
  wasAccepted: boolean;

  // ---- Step 2 (`docs/sessions-step2.md`) ----
  /** An unanswered "another time" for this session, if any. */
  pendingProposal: {
    id: string;
    startsAt: string;
    endsAt: string;
    expiresAt: string;
    /** `true` when the viewer suggested it (they can withdraw it; the other side answers). */
    byMe: boolean;
  } | null;
  /** Accepted time changes so far. */
  rescheduleCount: number;
  confirmedByMe: boolean;
  confirmedByOther: boolean;
  /** The viewer's own problem report on this session. */
  myReport: {
    reason: SessionReportReason;
    status: 'open' | 'resolved';
    outcome: 'took_place' | 'did_not_take_place' | null;
  } | null;
  /** The booker's review: the viewer's own (booker) or the one about them (Mindsetter, if shown). */
  review: { rating: number; body: string | null } | null;
  /** What the viewer may do now (the server checks again on every action). */
  can: { propose: boolean; confirm: boolean; report: boolean; review: boolean };
};

export type BookingsOverview = {
  /** Mindsetter: requests waiting for my answer, soonest first. */
  requests: BookingItem[];
  /** Mindsetter: accepted sessions with me — upcoming first, then past. */
  withMe: { upcoming: BookingItem[]; past: BookingItem[] };
  /** Booker: my requests and sessions. */
  mine: { waiting: BookingItem[]; upcoming: BookingItem[]; past: BookingItem[] };
};

const COLUMNS =
  'id, status, starts_at, ends_at, duration_min, topic, request_message, meet_url, expires_at, created_at, cancelled_by, cancel_reason, booker_timezone, mindsetter_id, booker_id, session_type, responded_at, reschedule_count, booker_confirmed_at, mindsetter_confirmed_at';

type ProposalRow = {
  id: string;
  session_id: string;
  proposed_by: string;
  starts_at: string;
  ends_at: string;
  status: string;
  expires_at: string;
};

function effective(status: string, startsAt: string, endsAt: string, expiresAt: string | null) {
  const now = Date.now();
  if (status === 'requested' && expiresAt && new Date(expiresAt).getTime() <= now) return 'expired';
  if (status === 'requested' && new Date(startsAt).getTime() <= now) return 'expired';
  if (status === 'scheduled' && new Date(endsAt).getTime() <= now) return 'completed';
  return status as FreeSessionStatus;
}

export async function loadBookingsOverview(viewerId: string): Promise<BookingsOverview> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('sessions')
    .select(COLUMNS)
    .eq('session_type', 'free')
    .or(`booker_id.eq.${viewerId},mindsetter_id.eq.${viewerId}`)
    .not('starts_at', 'is', null)
    // Newest first, so a long history can never push out the upcoming ones (re-sorted below).
    .order('starts_at', { ascending: false })
    .limit(500);
  if (error) {
    console.error('[sessions] bookings read failed:', error.message);
    return {
      requests: [],
      withMe: { upcoming: [], past: [] },
      mine: { waiting: [], upcoming: [], past: [] },
    };
  }
  const rows = [...(data ?? [])].reverse();
  const otherIds = [
    ...new Set(
      rows.map((row) => (row.mindsetter_id === viewerId ? row.booker_id : row.mindsetter_id)),
    ),
  ].filter(Boolean) as string[];
  const people = new Map<string, BookingItem['other']>();
  if (otherIds.length > 0) {
    const { data: profiles } = await supabase
      .from('profiles')
      .select('id, username, full_name, last_name, avatar_url')
      .in('id', otherIds);
    for (const p of profiles ?? []) {
      people.set(p.id, {
        id: p.id,
        username: p.username,
        name: [p.full_name, p.last_name].filter(Boolean).join(' ').trim() || `@${p.username}`,
        avatarUrl: p.avatar_url,
      });
    }
  }

  // Step 2 extras — each read through the viewer's own session (RLS: participants / own rows).
  const activeIds = rows
    .filter((row) => row.status === 'requested' || row.status === 'scheduled')
    .map((row) => row.id);
  const [proposalsRes, reportsRes, reviewsRes] = await Promise.all([
    activeIds.length > 0
      ? supabase
          .from('session_time_proposals')
          .select('id, session_id, proposed_by, starts_at, ends_at, status, expires_at')
          .in('session_id', activeIds)
      : Promise.resolve({ data: [] as ProposalRow[] }),
    supabase
      .from('session_reports')
      .select('session_id, reason, status, outcome')
      .eq('reporter_id', viewerId),
    supabase
      .from('session_reviews')
      .select('session_id, rating, body, is_hidden')
      .or(`author_id.eq.${viewerId},mindsetter_id.eq.${viewerId}`)
      .order('created_at', { ascending: false })
      .limit(500),
  ]);
  const proposalsBySession = new Map<string, ProposalRow[]>();
  for (const proposal of (proposalsRes.data ?? []) as ProposalRow[]) {
    const list = proposalsBySession.get(proposal.session_id) ?? [];
    list.push(proposal);
    proposalsBySession.set(proposal.session_id, list);
  }
  const reportBySession = new Map((reportsRes.data ?? []).map((r) => [r.session_id, r] as const));
  const reviewBySession = new Map(
    (reviewsRes.data ?? []).filter((r) => !r.is_hidden).map((r) => [r.session_id, r] as const),
  );
  const now = Date.now();

  const items: BookingItem[] = rows.map((row) => {
    const asMindsetter = row.mindsetter_id === viewerId;
    const otherId = (asMindsetter ? row.booker_id : row.mindsetter_id) ?? '';
    const effectiveStatus = effective(row.status, row.starts_at!, row.ends_at!, row.expires_at);
    const proposals = proposalsBySession.get(row.id) ?? [];
    const pending = proposals.find(
      (p) => p.status === 'pending' && new Date(p.expires_at).getTime() > now,
    );
    const report = reportBySession.get(row.id);
    const review = reviewBySession.get(row.id);
    const confirmedByMe = Boolean(
      asMindsetter ? row.mindsetter_confirmed_at : row.booker_confirmed_at,
    );
    const confirmedByOther = Boolean(
      asMindsetter ? row.booker_confirmed_at : row.mindsetter_confirmed_at,
    );
    const rescheduleCount = row.reschedule_count ?? 0;
    const ended = effectiveStatus === 'completed';
    const canProposeMore = !pending && proposals.length < SESSION_RULES.maxProposalsPerSession;
    const can = {
      propose:
        canProposeMore &&
        ((effectiveStatus === 'scheduled' &&
          new Date(row.starts_at!).getTime() - now >=
            SESSION_RULES.rescheduleCutoffHours * 3_600_000 &&
          rescheduleCount < SESSION_RULES.maxReschedulesPerSession) ||
          (effectiveStatus === 'requested' && asMindsetter)),
      confirm:
        ended &&
        !confirmedByMe &&
        !report &&
        withinDaysAfterEnd(row.ends_at!, SESSION_RULES.confirmWindowDays, now),
      report:
        (ended || effectiveStatus === 'disputed') &&
        !report &&
        withinDaysAfterEnd(row.ends_at!, SESSION_RULES.reportWindowDays, now),
      review:
        !asMindsetter &&
        ended &&
        !review &&
        withinDaysAfterEnd(row.ends_at!, SESSION_RULES.reviewWindowDays, now),
    };
    return {
      id: row.id,
      status: row.status as FreeSessionStatus,
      effectiveStatus,
      startsAt: row.starts_at!,
      endsAt: row.ends_at!,
      durationMin: row.duration_min ?? 0,
      topic: row.topic,
      requestMessage: row.request_message,
      // The link is only useful (and only shown) once the session is accepted.
      meetUrl:
        row.status === 'scheduled' || row.status === 'completed'
          ? safeMeetingHref(row.meet_url)
          : null,
      expiresAt: row.expires_at,
      createdAt: row.created_at,
      // Neither side: an admin did it, or settled a report as "did not take place".
      cancelledBy:
        row.cancelled_by === viewerId ? 'me' : row.cancelled_by === otherId ? 'other' : 'team',
      cancelReason: row.cancel_reason,
      bookerTimeZone: row.booker_timezone && canonicalTimeZone(row.booker_timezone),
      other: people.get(otherId) ?? { id: otherId, name: '—', username: '', avatarUrl: null },
      asMindsetter,
      // `responded_at` is set by Accept and Decline; a declined one never reaches "cancelled".
      wasAccepted: Boolean(row.responded_at),
      pendingProposal: pending
        ? {
            id: pending.id,
            startsAt: pending.starts_at,
            endsAt: pending.ends_at,
            expiresAt: pending.expires_at,
            byMe: pending.proposed_by === viewerId,
          }
        : null,
      rescheduleCount,
      confirmedByMe,
      confirmedByOther,
      myReport: report
        ? {
            reason: report.reason as SessionReportReason,
            status: report.status === 'resolved' ? 'resolved' : 'open',
            outcome:
              report.outcome === 'took_place' || report.outcome === 'did_not_take_place'
                ? report.outcome
                : null,
          }
        : null,
      review: review ? { rating: review.rating, body: review.body } : null,
      can,
    };
  });

  const byStartDesc = (a: BookingItem, b: BookingItem) => b.startsAt.localeCompare(a.startsAt);
  const asM = items.filter((item) => item.asMindsetter);
  const asB = items.filter((item) => !item.asMindsetter);
  return {
    requests: asM.filter((item) => item.effectiveStatus === 'requested'),
    withMe: {
      upcoming: asM.filter((item) => item.effectiveStatus === 'scheduled'),
      // A request the booker withdrew before it was ever accepted isn't a session "with me".
      past: asM
        .filter(
          (item) =>
            item.effectiveStatus === 'completed' ||
            item.effectiveStatus === 'disputed' ||
            (item.effectiveStatus === 'cancelled' && item.wasAccepted),
        )
        .sort(byStartDesc),
    },
    mine: {
      waiting: asB.filter((item) => item.effectiveStatus === 'requested'),
      upcoming: asB.filter((item) => item.effectiveStatus === 'scheduled'),
      past: asB
        .filter((item) =>
          ['completed', 'disputed', 'cancelled', 'declined', 'expired'].includes(
            item.effectiveStatus,
          ),
        )
        .sort(byStartDesc),
    },
  };
}

/**
 * How many requests wait for this Mindsetter's answer (menu badge). Cached per request: the header
 * and the cabinet layout both ask for it on the same render.
 */
export const countOpenRequests = cache(async (viewerId: string): Promise<number> => {
  const supabase = await createClient();
  const { count } = await supabase
    .from('sessions')
    .select('id', { count: 'exact', head: true })
    .eq('mindsetter_id', viewerId)
    .eq('status', 'requested')
    .gt('expires_at', new Date().toISOString());
  return count ?? 0;
});

/** The Mindsetter's default meeting link (own row, through RLS), or ''. */
export async function loadMeetingLink(viewerId: string): Promise<string> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('session_meeting_links')
    .select('meeting_url')
    .eq('mindsetter_id', viewerId)
    .maybeSingle();
  return data?.meeting_url ?? '';
}
