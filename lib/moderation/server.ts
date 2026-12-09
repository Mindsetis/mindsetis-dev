import 'server-only';

import { notifyTeam } from '@/lib/email/team';
import { createClient as createServiceClient } from '@/lib/supabase/service';

/**
 * Tell the team inbox that a person finished their profile and now waits for the catalog review
 * (09.12.2026, `docs/moderation-order-roles.md`). Called where onboarding completes: the Member
 * wizard's last step and the Mindsetter wizard's finalize. Best effort and once per person
 * (`dedupKey`): only while the profile is still `pending`, and only when it would actually show in
 * the catalog once approved (`profile_catalog_ready`) — otherwise the admin queue doesn't list it
 * yet either. Service role: the person's own action, reading their own row plus their email.
 */
export async function notifyTeamProfileWaiting(userId: string): Promise<void> {
  try {
    const service = createServiceClient();
    const { data: profile, error } = await service
      .from('profiles')
      .select('catalog_status, account_type, full_name, last_name, username')
      .eq('id', userId)
      .maybeSingle();
    if (error || !profile || profile.catalog_status !== 'pending') return;

    const { data: ready, error: readyError } = await service.rpc('profile_catalog_ready', {
      uid: userId,
    });
    if (readyError) {
      console.error('[moderation] readiness check failed:', readyError.message);
      return;
    }
    if (!ready) return;

    const { data: authUser } = await service.auth.admin.getUserById(userId);
    const name = [profile.full_name, profile.last_name].filter(Boolean).join(' ').trim();
    await notifyTeam({
      kind: 'profile_review',
      rows: [
        { label: 'Name', value: name || null },
        { label: 'Username', value: profile.username ? `@${profile.username}` : null },
        { label: 'Type', value: profile.account_type === 'mindsetter' ? 'Mindsetter' : 'Member' },
        { label: 'Email', value: authUser?.user?.email ?? null },
      ],
      adminPath: `/admin/users/${userId}`,
      dedupKey: `profile-review:${userId}`,
    });
  } catch (cause) {
    console.error('[moderation] team notice failed:', cause);
  }
}
