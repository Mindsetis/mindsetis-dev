import 'server-only';

import { z } from 'zod';

import { staffCan } from '@/lib/admin/permissions';
import { ActionError } from '@/lib/api/errors';
import { getStaffRole, requireActiveUser } from '@/lib/auth/guards';
import { createClient } from '@/lib/supabase/server';
import type { Database } from '@/lib/supabase/types.gen';

/**
 * Whose profile a section-editor Server Action writes (admin profile editing, 14.11.2026).
 *
 * Every cabinet section action — Hero, Social links, the eleven Mindsetter sections, their photo
 * uploads — accepts an optional `targetUserId`. Absent (or the caller's own id), the action works
 * exactly as before: on the caller's own row (refused while the caller's account is blocked). Present, it is honoured ONLY for a caller with the
 * team role with `users.manage` — admin or manager (the admin panel opens the same forms for
 * someone else); anyone else, a moderator included, gets
 * `forbidden`, so a member can never aim a save at another profile by adding the field by hand.
 *
 * The write still goes through the caller's own session — RLS (`profiles_update_staff`,
 * `mindsetter_profiles_update_staff`, the admin storage policies of migration
 * 20261114170000) is what lets an admin touch another row, and the database logs every such edit
 * (`audit_staff_profile_edit`). No service role.
 */
export const profileSubjectFields = z.object({
  targetUserId: z.string().uuid().optional(),
});

export type ProfileSubject = {
  /** The profile row (and Storage folder) the action reads and writes. */
  userId: string;
  /** `true` = an admin editing someone else. Wizard bookkeeping (progress counter, promotion to
   * Mindsetter) is skipped then: the admin edits a profile, they don't walk its owner's signup. */
  byAdmin: boolean;
};

export async function resolveProfileSubject(
  targetUserId: string | undefined,
): Promise<ProfileSubject> {
  const user = await requireActiveUser();
  if (!targetUserId || targetUserId === user.id) return { userId: user.id, byAdmin: false };

  if (!staffCan(await getStaffRole(user.id), 'users.manage')) {
    throw new ActionError('forbidden', 'Your team role can’t edit other people’s profiles.');
  }

  const supabase = await createClient();
  const { data: target } = await supabase
    .from('profiles')
    .select('id')
    .eq('id', targetUserId)
    .maybeSingle();
  if (!target) throw new ActionError('not_found', 'User not found.');

  return { userId: targetUserId, byAdmin: true };
}

type MindsetterProfileWrite = Omit<
  Database['public']['Tables']['mindsetter_profiles']['Update'],
  'id' | 'is_public' | 'onboarding_step' | 'created_at' | 'updated_at'
>;

/**
 * Writes Mindsetter-section columns for the subject. The owner keeps the original `upsert` (their
 * row may not exist yet mid-wizard). An admin gets a plain UPDATE: the row exists for anyone whose
 * Mindsetter sections the panel offers, and an upsert would also be checked against the INSERT
 * policy, which only ever allows a member's own row.
 */
export async function writeMindsetterColumns(
  supabase: Awaited<ReturnType<typeof createClient>>,
  subject: ProfileSubject,
  columns: MindsetterProfileWrite,
): Promise<{ error: { message: string; code?: string } | null }> {
  if (!subject.byAdmin) {
    return supabase
      .from('mindsetter_profiles')
      .upsert({ id: subject.userId, ...columns }, { onConflict: 'id' });
  }

  const { data, error } = await supabase
    .from('mindsetter_profiles')
    .update(columns)
    .eq('id', subject.userId)
    .select('id');
  if (error) return { error };
  // A Mindsetter account without its `mindsetter_profiles` row (only reachable after a manual
  // data fix) — say so, rather than letting the caller report a generic server error.
  if (!data?.length) {
    throw new ActionError('not_found', 'This person has no Mindsetter page to edit yet.');
  }
  return { error: null };
}
