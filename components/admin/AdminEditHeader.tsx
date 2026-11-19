import { ExternalLink, PencilLine } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { ADMIN_PANEL, StatusPill } from '@/components/admin/ui';
import { AccountAvatar } from '@/components/layout/AccountAvatar';
import { Link } from '@/i18n/navigation';
import { adminDisplayName } from '@/lib/admin/format';
import type { AdminUserDetail } from '@/lib/admin/queries';
import { cn } from '@/lib/utils';

/**
 * Top of every admin profile-editing page: WHOSE profile is open, in an amber "editing" frame so
 * it can never be mistaken for the admin's own cabinet, plus the reminder that saves go live and
 * are logged (the database writes `user.profile_edit` for each one).
 */
export async function AdminEditHeader({ user }: { user: AdminUserDetail }) {
  const t = await getTranslations('admin.edit');
  const tUser = await getTranslations('admin.user');

  const publicHref =
    user.account_type === 'mindsetter'
      ? user.is_public
        ? `/mindsetters/${user.username}`
        : null
      : `/members/${user.username}`;

  return (
    <header
      className={cn(
        ADMIN_PANEL,
        'flex flex-col gap-4 bg-gradient-to-br from-[#f5b74f]/[0.10] to-transparent p-5 ring-[#f5b74f]/35 sm:flex-row sm:items-center sm:justify-between sm:p-6',
      )}
    >
      <div className="flex min-w-0 items-center gap-4">
        <AccountAvatar
          avatarUrl={user.avatar_url}
          displayName={adminDisplayName(user)}
          className="size-14 shrink-0 ring-2 ring-white/15"
        />
        <div className="flex min-w-0 flex-col gap-1.5">
          <StatusPill tone="warning">
            <PencilLine className="size-3.5" aria-hidden="true" />
            {t('editing')}
          </StatusPill>
          <h1 className="font-display text-[24px] leading-tight break-words md:text-[28px]">
            {adminDisplayName(user)}
          </h1>
          <p className="text-sm text-muted-foreground">{t('note')}</p>
        </div>
      </div>
      {publicHref ? (
        <Link
          href={publicHref}
          target="_blank"
          className="inline-flex h-10 w-fit shrink-0 items-center gap-2 rounded-lg px-4 text-sm font-medium text-foreground ring-1 ring-white/15 transition-colors hover:bg-white/[0.06] hover:ring-white/30"
        >
          {tUser('openPublic')}
          <ExternalLink className="size-4" aria-hidden="true" />
        </Link>
      ) : null}
    </header>
  );
}
