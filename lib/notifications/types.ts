/**
 * In-app notifications (the header bell — Figma `1089:10418`, page `1644:22904`). Client-safe.
 *
 * Rows hold only a `type` and a small `payload` of facts (who, which session, when); the text is
 * built at display time from `messages/*.json` → `notifications`, in the viewer's language and
 * time zone. Rows are written by server code / database functions only (`docs/sessions-step2.md`).
 */
import { z } from 'zod';

export const NOTIFICATION_TYPES = [
  'session_request',
  'session_accepted',
  'session_declined',
  'session_cancelled',
  'session_expired',
  'session_starts_soon',
  'time_proposed',
  'time_accepted',
  'time_declined',
  'time_expired',
  'session_follow_up',
  'review_received',
  'report_received',
  'report_resolved',
  'profile_verified',
  // The team's catalog review (09.12.2026, `docs/moderation-order-roles.md`).
  'profile_approved',
  'profile_rejected',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** Types that belong to the "Session requests" tab of the notifications page. */
export const SESSION_REQUEST_TYPES: readonly NotificationType[] = [
  'session_request',
  'time_proposed',
];

const isoString = z.string().datetime({ offset: true });

/** What a payload may carry. Anything unexpected is dropped, never trusted. */
export const notificationPayloadSchema = z
  .object({
    sessionId: z.string().uuid().optional(),
    startsAt: isoString.optional(),
    endsAt: isoString.optional(),
    durationMin: z.number().int().optional(),
    topic: z.string().max(200).nullish(),
    asMindsetter: z.boolean().optional(),
    other: z
      .object({
        id: z.string().uuid(),
        name: z.string().max(200),
        username: z.string().max(60).nullish(),
        avatarUrl: z.string().max(1000).nullish(),
      })
      .nullish(),
    proposedStartsAt: isoString.optional(),
    proposedEndsAt: isoString.optional(),
    rating: z.number().int().min(1).max(5).optional(),
    outcome: z.enum(['took_place', 'did_not_take_place']).optional(),
    reporterName: z.string().max(200).optional(),
    reason: z.string().max(40).optional(),
    byMindsetis: z.boolean().optional(),
    /** The team's note on a catalog rejection (`profile_rejected`). */
    note: z.string().max(1000).optional(),
  })
  .passthrough();
export type NotificationPayload = z.infer<typeof notificationPayloadSchema>;

/** What became of the thing an actionable notification is about (shown instead of buttons). */
export type NotificationOutcome =
  'accepted' | 'declined' | 'expired' | 'cancelled' | 'withdrawn' | 'answered';

/**
 * The LIVE state of an actionable notification (`session_request`, `time_proposed`), read when
 * the list is loaded: still waiting for an answer, or what happened since (owner's ask,
 * 01.12.2026 — no stale Accept / Decline buttons).
 */
export type NotificationState = { actionable: boolean; outcome: NotificationOutcome | null };

export type NotificationItem = {
  id: string;
  type: NotificationType;
  payload: NotificationPayload;
  readAt: string | null;
  createdAt: string;
  /** Only for actionable types; absent = unknown (treat as not actionable). */
  state?: NotificationState;
};

/** A stored row → a safe item, or `null` when the type/payload isn't one this app knows. */
export function toNotificationItem(row: {
  id: string;
  type: string;
  payload: unknown;
  read_at: string | null;
  created_at: string | null;
}): NotificationItem | null {
  if (!(NOTIFICATION_TYPES as readonly string[]).includes(row.type)) return null;
  const parsed = notificationPayloadSchema.safeParse(row.payload ?? {});
  return {
    id: row.id,
    type: row.type as NotificationType,
    payload: parsed.success ? parsed.data : {},
    readAt: row.read_at,
    createdAt: row.created_at ?? new Date(0).toISOString(),
  };
}

/**
 * Where clicking a notification goes. Session ones open Bookings on the right tab with the
 * session highlighted (`?session=<id>`); `action` asks that page to open a dialog right away
 * (the dropdown's inline Accept / Decline buttons).
 */
export function notificationHref(
  item: Pick<NotificationItem, 'type' | 'payload'>,
  action?: 'accept' | 'decline',
): string {
  const { payload } = item;
  if (item.type === 'profile_verified') return '/dashboard';
  if (item.type === 'profile_approved') return '/explore';
  if (item.type === 'profile_rejected') return '/dashboard/profile';
  if (item.type === 'report_received') {
    return payload.sessionId ? `/admin/sessions/${payload.sessionId}` : '/admin/reports';
  }
  if (!payload.sessionId) return '/dashboard/bookings';
  const params = new URLSearchParams();
  if (item.type === 'session_request') params.set('tab', 'requests');
  else params.set('tab', payload.asMindsetter ? 'with-me' : 'mine');
  params.set('session', payload.sessionId);
  if (action) params.set('do', action);
  return `/dashboard/bookings?${params.toString()}`;
}
