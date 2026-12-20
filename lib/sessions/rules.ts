/**
 * Booking rules for FREE 1:1 sessions (step 1, 01.12.2026 — `docs/sessions-step1.md`).
 *
 * TEMPORARY: the client has not answered these yet (who may book, how far ahead, notice, how
 * long a Mindsetter has to answer, limits). They live in this one file so changing a rule after
 * her answer is a one-line edit. Client-safe: no server imports.
 */
export const SESSION_RULES = {
  /**
   * Whether the 14-day verification limit (`profiles.access_restricted`) stops people from using
   * sessions. OFF since 10.12.2026 (owner): there is no way for a person to get verified yet, so the
   * limit only locked everyone out after two weeks. The daily job still sets the flag. Before
   * turning this on, give existing people a fresh `verification_deadline` and clear the flag —
   * otherwise they all lose sessions at once. Blocked accounts are stopped either way.
   */
  enforceVerificationDeadline: false as boolean,
  /** How many days ahead free slots are offered. */
  bookingWindowDays: 30,
  /** A session can't start sooner than this after the request is sent. */
  minNoticeHours: 24,
  /** Slots start every N minutes inside the Mindsetter's weekly windows. */
  slotStepMinutes: 30,
  /** A request the Mindsetter hasn't answered expires after this… */
  requestTtlHours: 48,
  /** …and at the latest this long before the session would start (so they always get ≥12 h,
   * given the 24 h notice). */
  requestCutoffHoursBeforeStart: 12,
  /** Open (`requested`) requests one member may have in total… */
  maxOpenRequestsPerBooker: 3,
  /** …and to the same Mindsetter (also enforced by a unique index in the database). */
  maxOpenRequestsPerMindsetter: 1,
  /** Requests one member may SEND in 24 h, whatever became of them (request → cancel loops). */
  maxRequestsPerDay: 6,
  /** …of which to the same Mindsetter. */
  maxRequestsPerMindsetterPerDay: 2,
  /** Longest request text. */
  maxRequestMessageLength: 1000,

  // ---- Step 2 (`docs/sessions-step2.md`) ---------------------------------------------------
  /** A new time can be proposed only while the current start is at least this far away. */
  rescheduleCutoffHours: 24,
  /** Accepted time changes per session ("Rescheduling — allowed once", Figma note). */
  maxReschedulesPerSession: 1,
  /** Proposals (any outcome) per session, so a "propose → withdraw" loop can't spam the other side. */
  maxProposalsPerSession: 3,
  /** An unanswered proposal lapses after this… */
  proposalTtlHours: 48,
  /** …and at the latest this long before the earlier of the two start times. */
  proposalCutoffHoursBeforeStart: 12,
  /** "Yes, it happened" can be pressed up to this many days after the end. */
  confirmWindowDays: 30,
  /** A problem can be reported up to this many days after the end. */
  reportWindowDays: 7,
  /** A review can be left up to this many days after the end. */
  reviewWindowDays: 30,
  /** Longest report text / review text. */
  maxReportLength: 2000,
  maxReviewLength: 1000,
  /** The "how did it go?" email goes out this long after the end. */
  followUpDelayMinutes: 60,
} as const;

/**
 * Version of the Session Agreement (`/session-agreement`, `legal.sessionAgreement` in the
 * dictionaries), stored with every request the booker agreed to. Change it whenever that text
 * changes: it is how we know WHICH text a person accepted.
 */
export const SESSION_AGREEMENT_VERSION = '2026-12-15';

/**
 * Reasons a participant can give in "Report a problem" (Figma `1775:38471`; four more since
 * 15.12.2026, after the client call). The same list is a CHECK on `session_reports.reason`.
 */
export const SESSION_REPORT_REASONS = [
  'did_not_take_place',
  'no_show',
  'late_or_left_early',
  'technical',
  'inappropriate',
  'spam_or_payment',
  'recorded_without_permission',
  'other',
] as const;
export type SessionReportReason = (typeof SESSION_REPORT_REASONS)[number];

/**
 * When an unanswered time proposal lapses: `proposalTtlHours` after it was sent, but never later
 * than `proposalCutoffHoursBeforeStart` before the earlier of the current and the proposed start
 * (and never in the past at the moment it is sent).
 */
export function proposalExpiresAt(sentAt: Date, currentStart: Date, proposedStart: Date): Date {
  const earlier = Math.min(currentStart.getTime(), proposedStart.getTime());
  const ttl = sentAt.getTime() + SESSION_RULES.proposalTtlHours * 3_600_000;
  const cutoff = earlier - SESSION_RULES.proposalCutoffHoursBeforeStart * 3_600_000;
  return new Date(Math.max(sentAt.getTime() + 3_600_000, Math.min(ttl, cutoff)));
}

/** Whether `now` is still inside a window of `days` after the session's end. */
export function withinDaysAfterEnd(endsAt: string, days: number, now = Date.now()): boolean {
  const end = new Date(endsAt).getTime();
  return end <= now && now <= end + days * 86_400_000;
}

/** Statuses that hold the time (the database refuses overlaps between them). */
export const ACTIVE_SESSION_STATUSES = ['requested', 'scheduled'] as const;

/** Free-session statuses (`docs/sessions-step1.md`). */
export const FREE_SESSION_STATUSES = [
  'requested',
  'scheduled',
  'declined',
  'expired',
  'cancelled',
  'completed',
  // Step 2: a participant reported a problem; the team decides (→ completed | cancelled).
  'disputed',
] as const;
export type FreeSessionStatus = (typeof FREE_SESSION_STATUSES)[number];

/**
 * When an unanswered request stops being valid: `requestTtlHours` after it was sent, but never
 * later than `requestCutoffHoursBeforeStart` before the session.
 */
export function requestExpiresAt(sentAt: Date, startsAt: Date): Date {
  const ttl = sentAt.getTime() + SESSION_RULES.requestTtlHours * 3_600_000;
  const cutoff = startsAt.getTime() - SESSION_RULES.requestCutoffHoursBeforeStart * 3_600_000;
  // Never already in the past when the request is sent (security review 01.12.2026).
  return new Date(Math.max(sentAt.getTime() + 3_600_000, Math.min(ttl, cutoff)));
}

/**
 * Meeting services a Mindsetter's link may point to: the link goes out in emails from our domain,
 * so an arbitrary site could be used for phishing (security review 01.12.2026).
 */
export const MEETING_HOSTS = [
  'meet.google.com',
  'zoom.us',
  'zoom.com',
  'teams.microsoft.com',
  'teams.live.com',
  'webex.com',
  'whereby.com',
  'meet.jit.si',
] as const;

export function isAllowedMeetingHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return MEETING_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

/**
 * A stored meeting link, only if it is still something we'd let a person click: https, no
 * credentials, an allowed meeting service. Checked again when SHOWN, not just when saved
 * (security review 01.12.2026, step 2 L2).
 */
export function safeMeetingHref(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      isAllowedMeetingHost(url.hostname)
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}
