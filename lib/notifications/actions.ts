'use server';

import { z } from 'zod';

import { createAction } from '@/lib/api';
import { ActionError } from '@/lib/api/errors';
import { requireUser } from '@/lib/auth/guards';
import { createClient } from '@/lib/supabase/server';

import { countUnreadNotifications, listNotifications } from './queries';

/**
 * Notifications actions for the header bell and the Notifications page. Reads go through the
 * viewer's own session (RLS: own rows only); marking as read goes through the database function
 * `mark_notifications_read`, which can only touch the caller's rows.
 */

const fetchSchema = z.object({
  limit: z.number().int().min(1).max(50).default(10),
  filter: z.enum(['all', 'unread', 'requests']).default('all'),
  before: z.string().datetime({ offset: true }).optional(),
  beforeId: z.string().uuid().optional(),
});

export const fetchNotifications = createAction(
  fetchSchema,
  async ({ limit, filter, before, beforeId }) => {
    const user = await requireUser();
    const [list, unread] = await Promise.all([
      listNotifications(user.id, { limit, filter, before, beforeId }),
      countUnreadNotifications(user.id),
    ]);
    return { ...list, unread };
  },
  { rateLimit: { key: 'notifications:read', limit: 120, window: '10 m' } },
);

export const fetchUnreadNotificationCount = createAction(
  z.object({}).default({}),
  async () => {
    const user = await requireUser();
    return { unread: await countUnreadNotifications(user.id) };
  },
  { rateLimit: { key: 'notifications:count', limit: 240, window: '10 m' } },
);

const markSchema = z.object({
  /** Omit to mark everything as read ("Mark all as read"). */
  ids: z.array(z.string().uuid()).min(1).max(100).optional(),
});

export const markNotificationsRead = createAction(
  markSchema,
  async ({ ids }) => {
    await requireUser();
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('mark_notifications_read', {
      p_ids: ids ?? undefined,
    });
    if (error) throw new ActionError('internal_error', 'Could not update notifications.');
    return { updated: typeof data === 'number' ? data : 0 };
  },
  { rateLimit: { key: 'notifications:mark', limit: 120, window: '10 m' } },
);
