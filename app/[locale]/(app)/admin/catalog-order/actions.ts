'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import type { AdminUserRow, CatalogPinPerson } from '@/lib/admin/queries';
import { createAction } from '@/lib/api';
import { ActionError } from '@/lib/api/errors';
import { requireStaffPermission } from '@/lib/auth/guards';
import { createClient } from '@/lib/supabase/server';
import { adminCatalogPinsSchema } from '@/lib/validation/admin';

/**
 * Admin → Catalog order (09.12.2026): which people come first on the All tab of Explore, per kind
 * (Mindsetters / Members), up to 24 each. Both actions need `site.edit` (admin, manager); the
 * database checks it again (`admin_set_catalog_pins`, which also logs `catalog.pins`). Everything
 * goes through the caller's session — no service role.
 */

/** Mindsetters or Members matching a name / nickname / email, for the picker. */
export const searchCatalogPeople = createAction(
  z.object({
    kind: z.enum(['mindsetter', 'member']),
    q: z.string().trim().min(1).max(120),
  }),
  async ({ kind, q }): Promise<CatalogPinPerson[]> => {
    await requireStaffPermission('site.edit');
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('staff_list_users', {
      p_search: q,
      p_account_type: kind,
      p_limit: 10,
    });
    if (error) {
      console.error('[admin/catalog-order] search failed:', error.message);
      return [];
    }
    return ((data ?? []) as AdminUserRow[]).map((row) => ({
      id: row.id,
      name: [row.full_name, row.last_name].filter(Boolean).join(' ').trim() || `@${row.username}`,
      username: row.username,
      avatarUrl: row.avatar_url,
      // Same conditions the catalog applies, as far as the list row shows them (the saved list
      // below carries the database's own answer).
      inCatalog:
        row.catalog_status === 'approved' && row.catalog_ready && row.is_public && !row.is_blocked,
    }));
  },
);

/** Replace the pinned list of one kind (the order of `ids` is the order shown). */
export const setCatalogPins = createAction(adminCatalogPinsSchema, async ({ kind, ids }) => {
  await requireStaffPermission('site.edit');
  const supabase = await createClient();
  const { error } = await supabase.rpc('admin_set_catalog_pins', { p_kind: kind, p_ids: ids });
  if (error) {
    if (error.code === '42501') throw new ActionError('forbidden', 'Not allowed.');
    if (error.code === '22023') throw new ActionError('validation_error', error.message);
    console.error('[admin/catalog-order] save failed:', error.message);
    throw new ActionError('internal_error', 'Could not save the order. Please try again.');
  }
  revalidatePath('/[locale]/explore', 'page');
  revalidatePath('/[locale]/admin/catalog-order', 'page');
  return { kind, count: ids.length };
});
