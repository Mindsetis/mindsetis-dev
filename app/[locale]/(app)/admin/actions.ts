'use server';

import { revalidatePath } from 'next/cache';

import { createAction } from '@/lib/api';
import { ActionError } from '@/lib/api/errors';
import { requireStaff } from '@/lib/auth/guards';
import { createClient } from '@/lib/supabase/server';
import {
  adminAmbassadorStatusSchema,
  adminCatalogRequestStatusSchema,
  adminIndustryCustomSchema,
  adminUserFlagSchema,
} from '@/lib/validation/admin';

/**
 * Back-office Server Actions (admin panel step 1, 14.11.2026). One role for now: `admin`.
 *
 * Every action: `requireStaff('admin')` first (server-side, never trusting the UI), then the
 * change through the CALLER's session client — RLS (`*_update_staff` policies) and the guard
 * triggers on profiles / mindsetter_profiles admit staff. No service role anywhere here.
 *
 * The activity log is NOT written from here: the database does it in the same transaction as
 * the change (`audit_staff_change()` trigger; `admin_set_role()` for roles —
 * `20261114120000_staff_admin_panel.sql`), so a change can't happen without its log row and a
 * row can't be forged from the client.
 */

async function adminSession() {
  const ctx = await requireStaff('admin');
  const supabase = await createClient();
  return { actorId: ctx.user.id, supabase };
}

function revalidateAdmin() {
  revalidatePath('/[locale]/admin', 'layout');
}

function fail(context: string, message: string, error: { message: string }): never {
  console.error(`[admin] ${context}:`, error.message);
  throw new ActionError('internal_error', message);
}

/** Verified badge on/off. Verifying also lifts the 14-day `access_restricted` flag. */
export const setUserVerified = createAction(adminUserFlagSchema, async ({ userId, value }) => {
  const { supabase } = await adminSession();
  const patch = value
    ? { verification_status: 'verified', access_restricted: false }
    : { verification_status: 'unverified' };
  const { data, error } = await supabase
    .from('profiles')
    .update(patch)
    .eq('id', userId)
    .select('id')
    .maybeSingle();
  if (error) fail('verify', 'Could not change verification.', error);
  if (!data) throw new ActionError('not_found', 'User not found.');
  revalidateAdmin();
  return { value };
});

/**
 * Publish / hide a person's public page. A Mindsetter's page is `mindsetter_profiles.is_public`;
 * a Member's (open to guests since 19.11.2026) is `profiles.page_hidden` — hidden Members leave
 * the catalog and their page is seen only by themselves and the team.
 */
export const setUserPublished = createAction(adminUserFlagSchema, async ({ userId, value }) => {
  const { supabase } = await adminSession();
  const { data: person, error: readError } = await supabase
    .from('profiles')
    .select('account_type')
    .eq('id', userId)
    .maybeSingle();
  if (readError) fail('publish', 'Could not change publication.', readError);
  if (!person) throw new ActionError('not_found', 'User not found.');

  if (person.account_type === 'mindsetter') {
    const { data, error } = await supabase
      .from('mindsetter_profiles')
      .update({ is_public: value })
      .eq('id', userId)
      .select('id')
      .maybeSingle();
    if (error) fail('publish', 'Could not change publication.', error);
    if (!data) throw new ActionError('not_found', 'This user has no Mindsetter page.');
  } else {
    const { data, error } = await supabase
      .from('profiles')
      .update({ page_hidden: !value })
      .eq('id', userId)
      .select('id')
      .maybeSingle();
    if (error) fail('publish', 'Could not change publication.', error);
    if (!data) throw new ActionError('not_found', 'User not found.');
  }
  revalidateAdmin();
  return { value };
});

/**
 * Block / unblock. A blocked account disappears from public view and can't act in the app.
 * Admins can't be blocked (remove the role first) — otherwise the last admin could be locked
 * out of the panel for good.
 */
export const setUserBlocked = createAction(adminUserFlagSchema, async ({ userId, value }) => {
  const { actorId, supabase } = await adminSession();
  if (value) {
    if (userId === actorId) {
      throw new ActionError('forbidden', 'You can’t block your own account.');
    }
    const { data: role } = await supabase
      .from('staff_roles')
      .select('role')
      .eq('user_id', userId)
      .maybeSingle();
    if (role) {
      throw new ActionError('forbidden', 'Remove the admin role before blocking this account.');
    }
  }
  const { data, error } = await supabase
    .from('profiles')
    .update({ is_blocked: value })
    .eq('id', userId)
    .select('id')
    .maybeSingle();
  if (error) fail('block', 'Could not change the block.', error);
  if (!data) throw new ActionError('not_found', 'User not found.');
  revalidateAdmin();
  return { value };
});

/** Approve / reject a member's own "Other" industry text (shown publicly only once approved). */
export const setIndustryCustomStatus = createAction(
  adminIndustryCustomSchema,
  async ({ userId, status }) => {
    const { supabase } = await adminSession();
    const { data, error } = await supabase
      .from('profiles')
      .update({ industry_custom_status: status })
      .eq('id', userId)
      .not('industry_custom', 'is', null)
      .select('id')
      .maybeSingle();
    if (error) fail('industry', 'Could not change the industry status.', error);
    if (!data) throw new ActionError('not_found', 'This user has no custom industry.');
    revalidateAdmin();
    return { status };
  },
);

/**
 * Grant / revoke the `admin` role through `admin_set_role()` — one locked transaction that
 * checks the caller is an admin, refuses self-revoke and removing the last admin, and logs it.
 */
export const setUserAdmin = createAction(adminUserFlagSchema, async ({ userId, value }) => {
  const { actorId, supabase } = await adminSession();
  if (!value && userId === actorId) {
    throw new ActionError('forbidden', 'You can’t remove your own admin role.');
  }
  const { error } = await supabase.rpc('admin_set_role', { p_user_id: userId, p_admin: value });
  if (error) {
    if (error.code === 'P0002') throw new ActionError('not_found', 'User not found.');
    if (error.code === '23514') {
      throw new ActionError(
        'conflict',
        value ? 'This person already has another team role.' : 'At least one admin must remain.',
      );
    }
    if (error.code === '42501') throw new ActionError('forbidden', 'Not allowed.');
    fail('admin role', 'Could not change the admin role.', error);
  }
  revalidateAdmin();
  return { value };
});

/** Move an ambassador application through new → reviewed → approved / rejected. No emails yet. */
export const setAmbassadorStatus = createAction(
  adminAmbassadorStatusSchema,
  async ({ applicationId, status }) => {
    const { supabase } = await adminSession();
    const { data, error } = await supabase
      .from('ambassador_applications')
      .update({ status })
      .eq('id', applicationId)
      .select('id')
      .maybeSingle();
    if (error) fail('ambassador status', 'Could not change the application status.', error);
    if (!data) throw new ActionError('not_found', 'Application not found.');
    revalidateAdmin();
    return { status };
  },
);

/**
 * Move a catalog request ("Didn't find what you're looking for?") through new → in progress →
 * done. The table only lets an admin change `status` (column grant); the database logs it
 * (`audit_catalog_request_change()`). No email to the sender.
 */
export const setCatalogRequestStatus = createAction(
  adminCatalogRequestStatusSchema,
  async ({ requestId, status }) => {
    const { supabase } = await adminSession();
    const { data, error } = await supabase
      .from('catalog_requests')
      .update({ status })
      .eq('id', requestId)
      .select('id')
      .maybeSingle();
    if (error) fail('catalog request status', 'Could not change the request status.', error);
    if (!data) throw new ActionError('not_found', 'Request not found.');
    revalidateAdmin();
    return { status };
  },
);
