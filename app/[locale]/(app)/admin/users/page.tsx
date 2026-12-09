import { Users } from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { AdminListToolbar } from '@/components/admin/AdminListToolbar';
import { AdminPagination } from '@/components/admin/AdminPagination';
import {
  ADMIN_PANEL,
  ADMIN_TABLE_WRAP,
  ADMIN_TD,
  ADMIN_TH,
  ADMIN_THEAD,
  ADMIN_TR,
  AdminPageHeader,
  StatusPill,
} from '@/components/admin/ui';
import { UserStatusBadges } from '@/components/admin/UserStatusBadges';
import { AccountAvatar } from '@/components/layout/AccountAvatar';
import { Link } from '@/i18n/navigation';
import { adminDisplayName, formatAdminDate } from '@/lib/admin/format';
import { listAdminUsers } from '@/lib/admin/queries';
import { firstParams } from '@/lib/admin/search';
import { cn } from '@/lib/utils';
import { ADMIN_DEFAULT_PER_PAGE, adminUsersFilterSchema } from '@/lib/validation/admin';

type AdminUsersPageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * Users list. Filters are a plain GET form — shareable URLs, no client state, works without JS.
 * Search covers name, username, email and company (`staff_list_users`). `?review=pending` is the
 * catalog review queue (people who finished their profile and wait for a decision).
 */
export default async function AdminUsersPage({ params, searchParams }: AdminUsersPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const raw = await searchParams;
  const filter = adminUsersFilterSchema.parse(firstParams(raw));
  const t = await getTranslations('admin.users');
  const tAdmin = await getTranslations('admin');
  const { rows, total, page, perPage, pageCount } = await listAdminUsers(filter);
  const listParams = {
    q: filter.q,
    type: filter.type,
    verification: filter.verification,
    published: filter.published,
    blocked: filter.blocked,
    industry: filter.industry,
    review: filter.review,
  };
  const filtered = Object.values(listParams).some(Boolean);

  const filters = [
    {
      name: 'type',
      label: t('filters.type'),
      value: filter.type,
      options: [
        { value: 'member', label: t('type.member') },
        { value: 'mindsetter', label: t('type.mindsetter') },
      ],
    },
    {
      name: 'verification',
      label: t('filters.verification'),
      value: filter.verification,
      options: [
        { value: 'unverified', label: t('verification.unverified') },
        { value: 'pending', label: t('verification.pending') },
        { value: 'verified', label: t('verification.verified') },
        { value: 'rejected', label: t('verification.rejected') },
      ],
    },
    {
      name: 'published',
      label: t('filters.published'),
      value: filter.published,
      options: [
        { value: 'yes', label: t('published.yes') },
        { value: 'no', label: t('published.no') },
      ],
    },
    {
      name: 'blocked',
      label: t('filters.blocked'),
      value: filter.blocked,
      options: [
        { value: 'no', label: t('blocked.no') },
        { value: 'yes', label: t('blocked.yes') },
      ],
    },
    {
      name: 'industry',
      label: t('filters.industry'),
      value: filter.industry,
      options: [{ value: 'pending', label: t('industry.pending') }],
    },
    {
      name: 'review',
      label: t('filters.review'),
      value: filter.review,
      options: [
        { value: 'pending', label: t('review.pending') },
        { value: 'approved', label: t('review.approved') },
        { value: 'rejected', label: t('review.rejected') },
      ],
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <AdminPageHeader
        title={t('title')}
        description={t('description')}
        icon={<Users />}
        actions={
          <span className="rounded-full bg-white/[0.06] px-3 py-1.5 text-sm text-foreground ring-1 ring-white/10">
            {t('count', { count: total })}
          </span>
        }
      />

      <AdminListToolbar
        q={filter.q}
        searchLabel={t('searchLabel')}
        searchPlaceholder={t('searchPlaceholder')}
        filters={filters}
        hidden={{ perPage: perPage === ADMIN_DEFAULT_PER_PAGE ? undefined : String(perPage) }}
        resetHref="/admin/users"
        filtered={filtered}
      />

      {rows.length === 0 ? (
        <div
          className={cn(
            ADMIN_PANEL,
            'flex flex-col items-center gap-3 px-6 py-14 text-center text-sm text-muted-foreground',
          )}
        >
          <Users className="size-8 text-white/20" aria-hidden="true" />
          {t('empty')}
        </div>
      ) : (
        <div className={ADMIN_TABLE_WRAP}>
          <table className="w-full min-w-[820px] text-sm">
            <thead className={ADMIN_THEAD}>
              <tr>
                <th className={ADMIN_TH}>{t('columns.user')}</th>
                <th className={ADMIN_TH}>{t('columns.type')}</th>
                <th className={ADMIN_TH}>{t('columns.status')}</th>
                <th className={ADMIN_TH}>{t('columns.joined')}</th>
                <th className={ADMIN_TH}>{t('columns.lastSignIn')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((user) => (
                <tr key={user.id} className={cn(ADMIN_TR, user.is_blocked && 'bg-error/[0.04]')}>
                  <td className={ADMIN_TD}>
                    {/* Capped width: `truncate` alone can't shrink an auto-layout table column,
                        so one long email used to push the dates off-screen at 1440px. */}
                    <Link
                      href={`/admin/users/${user.id}`}
                      title={`@${user.username} · ${user.email ?? ''}`}
                      className="group flex max-w-[320px] items-center gap-3 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <AccountAvatar
                        avatarUrl={user.avatar_url}
                        displayName={adminDisplayName(user)}
                        className="size-10 shrink-0 ring-2 ring-white/10"
                      />
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="truncate font-bold text-foreground transition-colors group-hover:text-primary">
                          {adminDisplayName(user)}
                        </span>
                        <span className="truncate text-xs text-muted-foreground">
                          @{user.username} · {user.email}
                        </span>
                      </span>
                    </Link>
                  </td>
                  <td className={ADMIN_TD}>
                    <StatusPill tone={user.account_type === 'mindsetter' ? 'info' : 'muted'}>
                      {t(`type.${user.account_type as 'member'}`)}
                    </StatusPill>
                  </td>
                  <td className={cn(ADMIN_TD, 'min-w-[220px]')}>
                    <UserStatusBadges user={user} />
                  </td>
                  <td className={cn(ADMIN_TD, 'whitespace-nowrap text-muted-foreground')}>
                    {formatAdminDate(user.created_at, locale)}
                  </td>
                  <td className={cn(ADMIN_TD, 'whitespace-nowrap text-muted-foreground')}>
                    {formatAdminDate(user.last_sign_in_at, locale) ?? (
                      <span className="text-white/30">{t('never')}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <AdminPagination
        path="/admin/users"
        params={listParams}
        page={page}
        pageCount={pageCount}
        perPage={perPage}
        total={total}
      />

      <p className="text-tiny text-muted-foreground">{tAdmin('timezoneNote')}</p>
    </div>
  );
}
