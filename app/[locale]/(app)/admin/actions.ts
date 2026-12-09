'use server';

import { revalidatePath } from 'next/cache';

import type { StaffPermission } from '@/lib/admin/permissions';
import { createAction } from '@/lib/api';
import { ActionError } from '@/lib/api/errors';
import { requireStaffPermission } from '@/lib/auth/guards';
import { siteUrl } from '@/lib/auth/site-url';
import { enqueueEmail } from '@/lib/email';
import { createClient } from '@/lib/supabase/server';
import {
  adminAmbassadorStatusSchema,
  adminCatalogRequestStatusSchema,
  adminIndustryCustomSchema,
  adminReviewProfileSchema,
  adminSetRoleSchema,
  adminUserFlagSchema,
} from '@/lib/validation/admin';

/**
 * Back-office Server Actions (admin panel step 1, 14.11.2026; team roles since 09.12.2026).
 *
 * Every action: `requireStaffPermission(<permission>)` first (server-side, never trusting the UI;
 * matrix in `lib/admin/permissions.ts`), then the change through the CALLER's session client —
 * RLS (`*_update_staff` policies, `staff_can`) and the guard triggers on profiles /
 * mindsetter_profiles admit staff. No service role anywhere here.
 *
 * The activity log is NOT written from here: the database does it in the same transaction as
 * the change (`audit_staff_change()` trigger; `admin_set_role()` for roles —
 * `20261114120000_staff_admin_panel.sql`), so a change can't happen without its log row and a
 * row can't be forged from the client.
 */

async function adminSession(permission: StaffPermission) {
  const ctx = await requireStaffPermission(permission);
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
  const { supabase } = await adminSession('users.manage');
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
 * The two moderator-level changes go through database functions (`admin_set_page_published`,
 * `admin_set_industry_custom_status`, 09.12.2026) rather than a direct UPDATE: moderators have no
 * write access to `profiles` at all. The functions check `users.moderate`, refuse your own
 * profile and (without `team.manage`) a team member's, and leave the audit row. Their error codes
 * map to messages here.
 */
function moderationError(
  error: { code?: string; message: string },
  area: 'publish' | 'industry',
  fallback: string,
): never {
  if (error.code === 'P0002') {
    throw new ActionError(
      'not_found',
      area === 'publish' ? 'This user has no public page.' : 'User not found.',
    );
  }
  if (error.code === '42501') {
    throw new ActionError('forbidden', 'You can’t change this for yourself or a team member.');
  }
  if (error.code === '22023' && area === 'industry') {
    throw new ActionError('not_found', 'This user has no custom industry.');
  }
  fail(area, fallback, error);
}

/**
 * Publish / hide a person's public page. A Mindsetter's page is `mindsetter_profiles.is_public`;
 * a Member's (open to guests since 19.11.2026) is `profiles.page_hidden` — hidden Members leave
 * the catalog and their page is seen only by themselves and the team.
 */
export const setUserPublished = createAction(adminUserFlagSchema, async ({ userId, value }) => {
  const { supabase } = await adminSession('users.moderate');
  const { error } = await supabase.rpc('admin_set_page_published', {
    p_user_id: userId,
    p_published: value,
  });
  if (error) moderationError(error, 'publish', 'Could not change publication.');
  revalidateAdmin();
  return { value };
});

/**
 * Block / unblock. A blocked account disappears from public view and can't act in the app.
 * Admins can't be blocked (remove the role first) — otherwise the last admin could be locked
 * out of the panel for good.
 */
export const setUserBlocked = createAction(adminUserFlagSchema, async ({ userId, value }) => {
  const { actorId, supabase } = await adminSession('users.manage');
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
      throw new ActionError('forbidden', 'Remove the team role before blocking this account.');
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
    const { supabase } = await adminSession('users.moderate');
    const { error } = await supabase.rpc('admin_set_industry_custom_status', {
      p_user_id: userId,
      p_status: status,
    });
    if (error) moderationError(error, 'industry', 'Could not change the industry status.');
    revalidateAdmin();
    return { status };
  },
);

/**
 * Give someone a team role (admin | manager | moderator) or take it away (`null`) through
 * `admin_set_role()` — one locked transaction that checks the caller has `team.manage` (admin),
 * refuses changing your own role and removing or demoting the last admin, and logs it.
 */
export const setUserRole = createAction(adminSetRoleSchema, async ({ userId, role }) => {
  const { actorId, supabase } = await adminSession('team.manage');
  if (userId === actorId) {
    throw new ActionError('forbidden', 'You can’t change your own team role.');
  }
  const { data, error } = await supabase.rpc('admin_set_role', {
    p_user_id: userId,
    // The generated type has no `null`, but the function takes it as "remove the role".
    p_role: role as string,
  });
  if (error) {
    if (error.code === 'P0002') throw new ActionError('not_found', 'User not found.');
    if (error.code === '23514') {
      throw new ActionError('conflict', 'At least one admin must remain.');
    }
    if (error.code === '22023') throw new ActionError('validation_error', 'Unknown team role.');
    if (error.code === '42501') {
      throw new ActionError('forbidden', 'Only an admin can change team roles.');
    }
    fail('team role', 'Could not change the team role.', error);
  }
  revalidateAdmin();
  return { role, changed: data === 'changed' };
});

type ReviewDecision = {
  previous: { status?: string; reviewedAt?: string | null };
  current: { status?: string; reviewedAt?: string | null };
  email?: string | null;
  full_name?: string | null;
  username?: string | null;
  account_type?: string | null;
};

/**
 * Catalog moderation: approve or reject a profile (`admin_review_profile()` — checks
 * `users.moderate`, refuses reviewing yourself, writes the activity log and the in-app
 * notification). The decision e-mail goes out from here, only when the decision really changed
 * something (a double click is a no-op in the database and sends nothing), and a failed e-mail
 * never undoes the decision.
 */
export const reviewProfile = createAction(
  adminReviewProfileSchema,
  async ({ userId, decision, note }) => {
    const { actorId, supabase } = await adminSession('users.moderate');
    if (userId === actorId) {
      throw new ActionError('forbidden', 'You can’t review your own profile.');
    }
    const { data, error } = await supabase.rpc('admin_review_profile', {
      p_user_id: userId,
      p_decision: decision,
      p_note: decision === 'rejected' ? note : undefined,
    });
    if (error) {
      if (error.code === 'P0002') throw new ActionError('not_found', 'User not found.');
      if (error.code === '22023') throw new ActionError('validation_error', error.message);
      if (error.code === '42501') throw new ActionError('forbidden', 'Not allowed.');
      fail('catalog review', 'Could not save the decision.', error);
    }

    const result = data as ReviewDecision | null;
    const changed = Boolean(result) && result?.previous.reviewedAt !== result?.current.reviewedAt;
    if (result && changed && result.email && result.username) {
      try {
        const actionUrl =
          decision === 'approved'
            ? siteUrl(
                `/${result.account_type === 'mindsetter' ? 'mindsetters' : 'members'}/${result.username}`,
              )
            : siteUrl('/dashboard/profile');
        await enqueueEmail({
          to: result.email,
          toName: result.full_name ?? undefined,
          templateKey: 'profile_review',
          locale: 'en',
          props: {
            decision,
            recipientName: result.full_name ?? undefined,
            note: decision === 'rejected' && note ? note : undefined,
            actionUrl,
          },
          dedupKey: `profile-review:${userId}:${decision}:${result.current.reviewedAt ?? ''}`,
        });
      } catch (cause) {
        console.error('[admin] profile review e-mail failed:', cause);
      }
    }

    revalidateAdmin();
    // An approved / rejected profile enters or leaves the catalog.
    revalidatePath('/[locale]/explore', 'page');
    return { decision, changed };
  },
  { rateLimit: { key: 'admin:review', limit: 120, window: '10 m' } },
);

/** Move an ambassador application through new → reviewed → approved / rejected. No emails yet. */
export const setAmbassadorStatus = createAction(
  adminAmbassadorStatusSchema,
  async ({ applicationId, status }) => {
    const { supabase } = await adminSession('requests.manage');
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
    const { supabase } = await adminSession('requests.manage');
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
