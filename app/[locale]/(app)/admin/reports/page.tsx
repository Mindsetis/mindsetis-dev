import { Flag } from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { AdminListToolbar } from '@/components/admin/AdminListToolbar';
import { AdminPagination } from '@/components/admin/AdminPagination';
import { PersonCell, SessionStatusPill } from '@/components/admin/session-ui';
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
import { Link } from '@/i18n/navigation';
import { formatAdminDate } from '@/lib/admin/format';
import { firstParams } from '@/lib/admin/search';
import { listAdminReports } from '@/lib/admin/sessions-queries';
import { SESSION_REPORT_REASONS } from '@/lib/sessions/rules';
import { cn } from '@/lib/utils';
import { ADMIN_DEFAULT_PER_PAGE } from '@/lib/validation/admin';
import { adminReportsFilterSchema, REPORT_STATUSES } from '@/lib/validation/admin-sessions';

type AdminReportsPageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** "Report a problem" queue: open reports first (the database orders them so), then resolved. */
export default async function AdminReportsPage({ params, searchParams }: AdminReportsPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const filter = adminReportsFilterSchema.parse(firstParams(await searchParams));
  const t = await getTranslations('admin.reports');
  const tAdmin = await getTranslations('admin');
  const { rows, total, page, perPage, pageCount } = await listAdminReports(filter, filter);
  const listParams = { q: filter.q, status: filter.status, reason: filter.reason };

  return (
    <div className="flex flex-col gap-6">
      <AdminPageHeader
        title={t('title')}
        description={t('description')}
        icon={<Flag />}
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
        filters={[
          {
            name: 'status',
            label: t('filters.status'),
            value: filter.status,
            options: REPORT_STATUSES.map((value) => ({ value, label: t(`status.${value}`) })),
          },
          {
            name: 'reason',
            label: t('filters.reason'),
            value: filter.reason,
            options: SESSION_REPORT_REASONS.map((value) => ({
              value,
              label: t(`reason.${value}`),
            })),
          },
        ]}
        hidden={{ perPage: perPage === ADMIN_DEFAULT_PER_PAGE ? undefined : String(perPage) }}
        resetHref="/admin/reports"
        filtered={Object.values(listParams).some(Boolean)}
      />

      {rows.length === 0 ? (
        <div
          className={cn(
            ADMIN_PANEL,
            'flex flex-col items-center gap-3 px-6 py-14 text-center text-sm text-muted-foreground',
          )}
        >
          <Flag className="size-8 text-white/20" aria-hidden="true" />
          {t('empty')}
        </div>
      ) : (
        <div className={ADMIN_TABLE_WRAP}>
          <table className="w-full min-w-[980px] text-sm">
            <thead className={ADMIN_THEAD}>
              <tr>
                <th className={ADMIN_TH}>{t('columns.reported')}</th>
                <th className={ADMIN_TH}>{t('columns.reason')}</th>
                <th className={ADMIN_TH}>{t('columns.reporter')}</th>
                <th className={ADMIN_TH}>{t('columns.other')}</th>
                <th className={ADMIN_TH}>{t('columns.session')}</th>
                <th className={ADMIN_TH}>{t('columns.status')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.id}
                  className={cn(ADMIN_TR, row.status === 'open' && 'bg-error/[0.04]')}
                >
                  <td className={cn(ADMIN_TD, 'whitespace-nowrap text-muted-foreground')}>
                    {formatAdminDate(row.created_at, locale)}
                  </td>
                  <td className={cn(ADMIN_TD, 'max-w-[300px]')}>
                    <span className="font-medium">{t(`reason.${row.reason as 'other'}`)}</span>
                    {row.details ? (
                      <span className="mt-1 line-clamp-3 block text-xs break-words text-muted-foreground">
                        {row.details}
                      </span>
                    ) : null}
                  </td>
                  <td className={ADMIN_TD}>
                    <PersonCell
                      id={row.reporter_id}
                      name={row.reporter_name}
                      username={row.reporter_username}
                      email={row.reporter_email}
                    />
                  </td>
                  <td className={ADMIN_TD}>
                    <PersonCell
                      id={row.other_id}
                      name={row.other_name}
                      username={row.other_username}
                      email={row.other_email}
                    />
                  </td>
                  <td className={cn(ADMIN_TD, 'max-w-[240px]')}>
                    <Link
                      href={`/admin/sessions/${row.session_id}`}
                      className="font-medium text-primary hover:underline"
                    >
                      {formatAdminDate(row.session_starts_at, locale) ?? t('openSession')}
                    </Link>
                    <span className="mt-1 flex flex-wrap items-center gap-2">
                      <SessionStatusPill status={row.session_status} />
                    </span>
                    {row.session_topic ? (
                      <span className="mt-1 line-clamp-1 block text-xs text-muted-foreground">
                        {row.session_topic}
                      </span>
                    ) : null}
                  </td>
                  <td className={ADMIN_TD}>
                    <span className="flex flex-col gap-1">
                      <StatusPill tone={row.status === 'open' ? 'danger' : 'success'}>
                        {t(`status.${row.status as 'open'}`)}
                      </StatusPill>
                      {row.outcome ? (
                        <span className="text-xs text-muted-foreground">
                          {t(`outcome.${row.outcome as 'took_place'}`)}
                        </span>
                      ) : null}
                      {row.resolution_note ? (
                        <span className="line-clamp-2 max-w-[200px] text-xs break-words text-muted-foreground">
                          {row.resolution_note}
                        </span>
                      ) : null}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <AdminPagination
        path="/admin/reports"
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
