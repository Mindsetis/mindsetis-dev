import { getTranslations } from 'next-intl/server';

import { StatusPill } from '@/components/admin/ui';
import type { AdminUserRow } from '@/lib/admin/queries';

/**
 * The status pills of one user, colour-coded: verified (teal), page published (blue) / hidden
 * (grey), blocked (red), team role (gradient), own industry waiting for review (amber), catalog
 * review (amber waiting / grey while the profile isn't finished / red rejected; approved is the
 * normal state and shows nothing, to keep the list calm).
 */
export async function UserStatusBadges({ user }: { user: AdminUserRow }) {
  const t = await getTranslations('admin.users');
  return (
    <span className="flex flex-wrap gap-1.5">
      {user.verification_status === 'verified' ? (
        <StatusPill tone="success">{t('verification.verified')}</StatusPill>
      ) : (
        <StatusPill tone="muted">
          {t(`verification.${user.verification_status as 'unverified'}`)}
        </StatusPill>
      )}
      {user.account_type === 'mindsetter' ? (
        user.is_public ? (
          <StatusPill tone="info">{t('published.yes')}</StatusPill>
        ) : (
          <StatusPill tone="muted">{t('published.no')}</StatusPill>
        )
      ) : !user.is_public ? (
        // A Member's page is public unless the team hid it (19.11.2026), so only "hidden" is news.
        <StatusPill tone="muted">{t('published.no')}</StatusPill>
      ) : null}
      {user.is_blocked ? <StatusPill tone="danger">{t('blocked.yes')}</StatusPill> : null}
      {user.staff_role === 'admin' ||
      user.staff_role === 'manager' ||
      user.staff_role === 'moderator' ? (
        <StatusPill tone="accent">{t(`badges.${user.staff_role}`)}</StatusPill>
      ) : null}
      {user.catalog_status === 'pending' ? (
        user.catalog_ready ? (
          <StatusPill tone="warning">{t('badges.catalogWaiting')}</StatusPill>
        ) : (
          <StatusPill tone="muted">{t('badges.catalogNotReady')}</StatusPill>
        )
      ) : user.catalog_status === 'rejected' ? (
        user.catalog_resubmitted_at && !user.is_blocked ? (
          <StatusPill tone="warning">{t('badges.catalogResubmitted')}</StatusPill>
        ) : (
          <StatusPill tone="danger">{t('badges.catalogRejected')}</StatusPill>
        )
      ) : null}
      {user.industry_custom && user.industry_custom_status === 'pending' ? (
        <StatusPill tone="warning">{t('badges.industryPending')}</StatusPill>
      ) : null}
    </span>
  );
}
