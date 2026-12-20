import 'server-only';

import { notifyTeam } from '@/lib/email/team';
import { createClient as createServiceClient } from '@/lib/supabase/service';

type ServiceClient = ReturnType<typeof createServiceClient>;

/** The person as the team notices describe them. Service role: their own row plus their email. */
async function loadPerson(service: ServiceClient, userId: string) {
  const { data: profile, error } = await service
    .from('profiles')
    .select('catalog_status, account_type, full_name, last_name, username')
    .eq('id', userId)
    .maybeSingle();
  if (error || !profile) return null;

  const { data: authUser } = await service.auth.admin.getUserById(userId);
  const name = [profile.full_name, profile.last_name].filter(Boolean).join(' ').trim();
  return {
    status: profile.catalog_status,
    rows: [
      { label: 'Name', value: name || null },
      { label: 'Username', value: profile.username ? `@${profile.username}` : null },
      { label: 'Type', value: profile.account_type === 'mindsetter' ? 'Mindsetter' : 'Member' },
      { label: 'Email', value: authUser?.user?.email ?? null },
    ],
  };
}

/**
 * Tell the team inbox that a person finished their profile and now waits for the catalog review
 * (09.12.2026, `docs/moderation-order-roles.md`). Called where onboarding completes: the Member
 * wizard's last step and the Mindsetter wizard's finalize. Best effort and once per person
 * (`dedupKey`): only while the profile is still `pending`, and only when it would actually show in
 * the catalog once approved (`profile_catalog_ready`) — otherwise the admin queue doesn't list it
 * yet either.
 */
export async function notifyTeamProfileWaiting(userId: string): Promise<void> {
  try {
    const service = createServiceClient();
    const person = await loadPerson(service, userId);
    if (person?.status !== 'pending') return;

    const { data: ready, error: readyError } = await service.rpc('profile_catalog_ready', {
      uid: userId,
    });
    if (readyError) {
      console.error('[moderation] readiness check failed:', readyError.message);
      return;
    }
    if (!ready) return;

    await notifyTeam({
      kind: 'profile_review',
      rows: person.rows,
      adminPath: `/admin/users/${userId}`,
      dedupKey: `profile-review:${userId}`,
    });
  } catch (cause) {
    console.error('[moderation] team notice failed:', cause);
  }
}

/**
 * Tell the team that a rejected person pressed "Send for review again"
 * (`request_catalog_review()`), with what the team had asked to change. Once per rejection.
 */
export async function notifyTeamProfileResubmitted(userId: string): Promise<void> {
  try {
    const service = createServiceClient();
    const person = await loadPerson(service, userId);
    if (person?.status !== 'rejected') return;
    const { data: review } = await service
      .from('profile_catalog_reviews')
      .select('note, reviewed_at')
      .eq('profile_id', userId)
      .maybeSingle();
    await notifyTeam({
      kind: 'profile_resubmitted',
      rows: [...person.rows, { label: 'We asked to change', value: review?.note }],
      adminPath: `/admin/users/${userId}`,
      dedupKey: `profile-resubmitted:${userId}:${review?.reviewed_at ?? ''}`,
    });
  } catch (cause) {
    console.error('[moderation] resubmitted notice failed:', cause);
  }
}

const CATALOG_STATUS_LABEL: Record<string, string> = {
  pending: 'Waiting for review',
  approved: 'Approved',
  rejected: 'Not approved',
};

/**
 * Tell the team that a Member finished the Mindsetter profile and became a Mindsetter
 * (15.12.2026). Called at the one member → mindsetter flip, so once per person.
 */
export async function notifyTeamNewMindsetter(userId: string): Promise<void> {
  try {
    const person = await loadPerson(createServiceClient(), userId);
    if (!person) return;
    await notifyTeam({
      kind: 'new_mindsetter',
      rows: [
        ...person.rows.filter((row) => row.label !== 'Type'),
        { label: 'Catalog', value: CATALOG_STATUS_LABEL[person.status] ?? person.status },
      ],
      adminPath: `/admin/users/${userId}`,
      dedupKey: `new-mindsetter:${userId}`,
    });
  } catch (cause) {
    console.error('[moderation] new Mindsetter notice failed:', cause);
  }
}
