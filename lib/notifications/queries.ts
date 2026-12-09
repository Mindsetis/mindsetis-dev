import 'server-only';

import { cache } from 'react';

import { createClient } from '@/lib/supabase/server';

import {
  type NotificationItem,
  type NotificationOutcome,
  type NotificationType,
  SESSION_REQUEST_TYPES,
  toNotificationItem,
} from './types';

/**
 * Reading the viewer's notifications — through their own session: RLS shows a person only their
 * own rows.
 */

export type NotificationFilter = 'all' | 'unread' | 'requests';

/** Unread count for the bell's dot / badge (one cheap head query per request). */
export const countUnreadNotifications = cache(async (userId: string): Promise<number> => {
  const supabase = await createClient();
  const { count, error } = await supabase
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .is('read_at', null);
  if (error) {
    console.error('[notifications] unread count failed:', error.message);
    return 0;
  }
  return count ?? 0;
});

/**
 * Newest first, `limit` at a time; `before` (a `created_at`) pages further back. Returns one extra
 * row's worth of knowledge as `hasMore`.
 */
export async function listNotifications(
  userId: string,
  {
    limit = 20,
    filter = 'all',
    before,
    beforeId,
  }: { limit?: number; filter?: NotificationFilter; before?: string; beforeId?: string },
): Promise<{ items: NotificationItem[]; hasMore: boolean }> {
  const supabase = await createClient();
  let query = supabase
    .from('notifications')
    .select('id, type, payload, read_at, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    // Rows from one database run share created_at: id breaks the tie so paging never skips one.
    .order('id', { ascending: false })
    .limit(limit + 1);
  if (filter === 'unread') query = query.is('read_at', null);
  if (filter === 'requests')
    query = query.in('type', [...SESSION_REQUEST_TYPES] as NotificationType[]);
  if (before && beforeId) {
    query = query.or(`created_at.lt.${before},and(created_at.eq.${before},id.lt.${beforeId})`);
  } else if (before) {
    query = query.lt('created_at', before);
  }
  const { data, error } = await query;
  if (error) {
    console.error('[notifications] list failed:', error.message);
    return { items: [], hasMore: false };
  }
  const rows = data ?? [];
  const items = rows
    .slice(0, limit)
    .map(toNotificationItem)
    .filter((item): item is NotificationItem => item !== null);
  await attachLiveState(userId, items);
  return { items, hasMore: rows.length > limit };
}

const SESSION_OUTCOME: Record<string, NotificationOutcome> = {
  scheduled: 'accepted',
  completed: 'accepted',
  disputed: 'accepted',
  declined: 'declined',
  expired: 'expired',
  cancelled: 'cancelled',
};

/**
 * Give each actionable notification its live state, from the session / proposal as they are NOW
 * (read through the viewer's own session: RLS shows participants their sessions and proposals).
 * A request is still answerable while it is `requested` and neither expired nor started; a
 * proposed time while that proposal is still `pending`, unexpired and not the viewer's own.
 */
async function attachLiveState(userId: string, items: NotificationItem[]): Promise<void> {
  const actionable = items.filter(
    (item) =>
      (item.type === 'session_request' || item.type === 'time_proposed') && item.payload.sessionId,
  );
  if (actionable.length === 0) return;
  const ids = [...new Set(actionable.map((item) => item.payload.sessionId!))];
  const supabase = await createClient();
  const [{ data: sessions }, { data: proposals }] = await Promise.all([
    supabase.from('sessions').select('id, status, starts_at, expires_at').in('id', ids),
    supabase
      .from('session_time_proposals')
      .select('session_id, proposed_by, starts_at, status, expires_at')
      .in('session_id', ids),
  ]);
  const now = Date.now();
  const sessionById = new Map((sessions ?? []).map((s) => [s.id, s] as const));

  for (const item of actionable) {
    const session = sessionById.get(item.payload.sessionId!);
    if (!session) {
      item.state = { actionable: false, outcome: null };
      continue;
    }
    const sessionGone = !['requested', 'scheduled'].includes(session.status);
    if (item.type === 'session_request') {
      const open =
        session.status === 'requested' &&
        (!session.expires_at || Date.parse(session.expires_at) > now) &&
        (!session.starts_at || Date.parse(session.starts_at) > now);
      item.state = open
        ? { actionable: true, outcome: null }
        : {
            actionable: false,
            outcome:
              session.status === 'requested'
                ? 'expired'
                : (SESSION_OUTCOME[session.status] ?? null),
          };
      continue;
    }
    // time_proposed: the proposal this notification announced (same session, same proposed start).
    const proposed = item.payload.proposedStartsAt
      ? Date.parse(item.payload.proposedStartsAt)
      : null;
    const proposal = (proposals ?? []).find(
      (p) =>
        p.session_id === session.id &&
        p.proposed_by !== userId &&
        (proposed === null || Date.parse(p.starts_at) === proposed),
    );
    if (proposal?.status === 'pending' && Date.parse(proposal.expires_at) > now && !sessionGone) {
      item.state = { actionable: true, outcome: null };
    } else if (sessionGone && session.status === 'cancelled') {
      item.state = { actionable: false, outcome: 'cancelled' };
    } else {
      const status = proposal?.status === 'pending' ? 'expired' : proposal?.status;
      item.state = {
        actionable: false,
        outcome:
          status === 'accepted' ||
          status === 'declined' ||
          status === 'expired' ||
          status === 'withdrawn'
            ? status
            : 'answered',
      };
    }
  }
}
