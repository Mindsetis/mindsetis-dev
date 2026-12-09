import 'server-only';

import { rolesWith } from '@/lib/admin/permissions';
import { createClient as createServiceClient } from '@/lib/supabase/service';

import type { NotificationPayload, NotificationType } from './types';

/**
 * Writing in-app notifications (server only, service role). Best-effort, like the emails: a failed
 * notification is logged and never undoes the change that caused it.
 *
 * The session part of the payload (who is on the other side, when, topic) is built by the
 * database (`session_notification_payload`) so the server actions and the pg_cron tick produce
 * exactly the same shape. `dedupKey` makes a retried action a no-op.
 */
export async function notifySessionInApp(
  type: NotificationType,
  sessionId: string,
  recipientId: string,
  extra: Partial<NotificationPayload> = {},
  dedupKey?: string,
): Promise<void> {
  try {
    const service = createServiceClient();
    const { data: base, error } = await service.rpc('session_notification_payload', {
      p_session: sessionId,
      p_recipient: recipientId,
    });
    if (error) throw error;
    const payload = {
      ...((base && typeof base === 'object' && !Array.isArray(base) ? base : {}) as object),
      ...extra,
    };
    const { error: insertError } = await service.rpc('notify_user', {
      p_user: recipientId,
      p_type: type,
      p_payload: payload,
      p_dedup: dedupKey ?? undefined,
    });
    if (insertError) throw insertError;
  } catch (cause) {
    console.error('[notifications] session notification failed:', type, cause);
  }
}

/**
 * A notification to every team member who can act on it — a new problem report goes to everyone
 * with `reports.resolve` (admin, manager, moderator since 09.12.2026).
 */
export async function notifyAdmins(
  type: NotificationType,
  payload: Partial<NotificationPayload>,
  dedupPrefix?: string,
): Promise<void> {
  try {
    const service = createServiceClient();
    const { data: admins, error } = await service
      .from('staff_roles')
      .select('user_id')
      .in('role', rolesWith('reports.resolve'));
    if (error) throw error;
    for (const { user_id: adminId } of admins ?? []) {
      if (!adminId) continue;
      const { error: insertError } = await service.rpc('notify_user', {
        p_user: adminId,
        p_type: type,
        p_payload: payload,
        p_dedup: dedupPrefix ? `${dedupPrefix}:${adminId}` : undefined,
      });
      if (insertError) console.error('[notifications] admin notification failed:', insertError);
    }
  } catch (cause) {
    console.error('[notifications] admin notifications failed:', type, cause);
  }
}

/**
 * Once a person has acted on a session (answered a request or a new time, cancelled, confirmed,
 * reported, reviewed — or, for an admin, settled it), their unread notifications about that
 * session are no longer news: mark them read so the bell count drops by itself. Best-effort.
 */
export async function markSessionNotificationsRead(
  userId: string,
  sessionId: string,
): Promise<void> {
  try {
    const service = createServiceClient();
    const { error } = await service
      .from('notifications')
      .update({ read_at: new Date().toISOString() })
      .eq('user_id', userId)
      .is('read_at', null)
      .eq('payload->>sessionId', sessionId);
    if (error) throw error;
  } catch (cause) {
    console.error('[notifications] mark session read failed:', cause);
  }
}

/**
 * A disputed session was settled: the "new report" notification went to every admin, so it is no
 * longer news for any of them — mark all of those read, not only the deciding admin's.
 */
export async function markReportNotificationsRead(sessionId: string): Promise<void> {
  try {
    const service = createServiceClient();
    const { error } = await service
      .from('notifications')
      .update({ read_at: new Date().toISOString() })
      .eq('type', 'report_received')
      .is('read_at', null)
      .eq('payload->>sessionId', sessionId);
    if (error) throw error;
  } catch (cause) {
    console.error('[notifications] mark report read failed:', cause);
  }
}
