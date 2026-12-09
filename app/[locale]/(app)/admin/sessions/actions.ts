'use server';

import { revalidatePath } from 'next/cache';

import { createAction } from '@/lib/api';
import { ActionError } from '@/lib/api/errors';
import { requireStaffPermission } from '@/lib/auth/guards';
import { cancelQueuedEmails } from '@/lib/email';
import {
  markReportNotificationsRead,
  markSessionNotificationsRead,
} from '@/lib/notifications/server';
import {
  closeSessionMeeting,
  notifySession,
  reminderKeys,
  type SessionRow,
} from '@/lib/sessions/server';
import { createClient } from '@/lib/supabase/server';
import {
  adminCancelSessionSchema,
  adminResolveReportsSchema,
} from '@/lib/validation/admin-sessions';

/**
 * Admin actions on sessions (01.12.2026). The team permission is re-checked here (cancel =
 * `sessions.manage`, settle reports = `reports.resolve`); the work is done by the
 * `admin_*` SQL functions through the CALLER's session (they check `staff_can` again, change the
 * rows, notify people in-app and write the activity log in one transaction). Only the e-mails
 * are sent from here, after the database change succeeded.
 */

type RpcError = { code?: string; message: string };

function mapError(context: string, error: RpcError): never {
  if (error.code === '42501') throw new ActionError('forbidden', 'Not allowed.');
  if (error.code === 'P0002') throw new ActionError('not_found', 'Session not found.');
  if (error.code === '23514') {
    throw new ActionError('conflict', 'The session is no longer in a state where this applies.');
  }
  if (error.code === '22023') throw new ActionError('validation_error', error.message);
  console.error(`[admin sessions] ${context}:`, error.message);
  throw new ActionError('internal_error', 'Something went wrong. Please try again.');
}

function revalidateSessions() {
  revalidatePath('/[locale]/admin', 'layout');
  revalidatePath('/[locale]/dashboard/bookings', 'page');
}

/** Cancel a requested / scheduled session with a reason; both people get an e-mail. */
export const cancelSessionAsAdmin = createAction(
  adminCancelSessionSchema,
  async ({ sessionId, reason }) => {
    const admin = await requireStaffPermission('sessions.manage');
    const supabase = await createClient();
    // The meeting link before the cancel clears it, to close its automatic Meet room afterwards.
    const { data: before } = await supabase
      .from('sessions')
      .select('meet_url')
      .eq('id', sessionId)
      .maybeSingle();
    const { data, error } = await supabase.rpc('admin_cancel_session', {
      p_session: sessionId,
      p_reason: reason,
    });
    if (error) mapError('cancel', error);
    const cancelled = data?.[0];
    if (!cancelled) throw new ActionError('not_found', 'Session not found.');

    // The change is done; e-mails are best-effort (`notifySession` logs its own failures).
    const row: SessionRow = {
      id: cancelled.id,
      mindsetter_id: cancelled.mindsetter_id,
      booker_id: cancelled.booker_id,
      starts_at: cancelled.starts_at,
      ends_at: cancelled.ends_at,
      duration_min: cancelled.duration_min,
      topic: cancelled.topic,
      request_message: null,
      booker_timezone: cancelled.booker_timezone,
      meet_url: null,
    };
    try {
      await cancelQueuedEmails(reminderKeys(row.id, row.starts_at));
    } catch (cause) {
      console.error('[admin sessions] could not withdraw reminders:', cause);
    }
    for (const side of ['booker', 'mindsetter'] as const) {
      await notifySession('cancelled_by_admin', row, side, {
        note: reason,
        dedupKey: `session:${row.id}:cancelled_by_admin:${side}`,
      });
    }

    await markSessionNotificationsRead(admin.user.id, sessionId);
    revalidateSessions();
    // Last, so a slow Google never holds up the e-mails: its automatic Google Meet room (if the
    // app made one) stops letting people in.
    await closeSessionMeeting(before?.meet_url ?? null, row.id);
    return { sessionId };
  },
  { rateLimit: { key: 'admin:sessions', limit: 60, window: '10 m' } },
);

/** Settle a disputed session: it took place (completed) or not (cancelled, review hidden). */
export const resolveSessionReports = createAction(
  adminResolveReportsSchema,
  async ({ sessionId, outcome, note }) => {
    await requireStaffPermission('reports.resolve');
    const supabase = await createClient();
    const { error } = await supabase.rpc('admin_resolve_session_reports', {
      p_session: sessionId,
      p_outcome: outcome,
      p_note: note ?? '',
    });
    if (error) mapError('resolve', error);
    await markReportNotificationsRead(sessionId);
    revalidateSessions();
    revalidatePath('/[locale]/mindsetters/[username]', 'page');
    return { sessionId, outcome };
  },
  { rateLimit: { key: 'admin:sessions', limit: 60, window: '10 m' } },
);
