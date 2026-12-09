import { CalendarClock, Flag } from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { AdminExportButtons } from '@/components/admin/AdminExportButtons';
import { ADMIN_LABEL_CLASS, AdminListToolbar } from '@/components/admin/AdminListToolbar';
import { AdminPagination } from '@/components/admin/AdminPagination';
import { PersonCell, RatingStars, SessionStatusPill } from '@/components/admin/session-ui';
import {
  ADMIN_FIELD,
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
import { listAdminSessions } from '@/lib/admin/sessions-queries';
import { cn } from '@/lib/utils';
import { ADMIN_DEFAULT_PER_PAGE } from '@/lib/validation/admin';
import { adminSessionsFilterSchema, SESSION_STATUSES } from '@/lib/validation/admin-sessions';

type AdminSessionsPageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * Every 1:1 session (free for now), newest request first. Filters are a plain GET form — shareable
 * URLs, no client state. The row opens the session card with the actions.
 */
export default async function AdminSessionsPage({ params, searchParams }: AdminSessionsPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const filter = adminSessionsFilterSchema.parse(firstParams(await searchParams));
  const t = await getTranslations('admin.sessions');
  const tAdmin = await getTranslations('admin');
  const { rows, total, page, perPage, pageCount } = await listAdminSessions(filter, filter);
  const listParams = {
    q: filter.q,
    status: filter.status,
    from: filter.from,
    to: filter.to,
    report: filter.report,
    sort: filter.sort,
  };
  const filtered = Object.values(listParams).some(Boolean);

  return (
    <div className="flex flex-col gap-6">
      <AdminPageHeader
        title={t('title')}
        description={t('description')}
        icon={<CalendarClock />}
        actions={
          <>
            <span className="self-center rounded-full bg-white/[0.06] px-3 py-1.5 text-sm text-foreground ring-1 ring-white/10">
              {t('count', { count: total })}
            </span>
            <AdminExportButtons list="sessions" params={listParams} />
          </>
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
            options: SESSION_STATUSES.map((value) => ({
              value,
              label: t(`status.${value}`),
            })),
          },
          {
            name: 'report',
            label: t('filters.report'),
            value: filter.report,
            options: [
              { value: 'yes', label: t('report.yes') },
              { value: 'no', label: t('report.no') },
            ],
          },
          {
            name: 'sort',
            label: t('filters.sort'),
            value: filter.sort,
            options: [
              { value: 'starts_asc', label: t('sort.startsAsc') },
              { value: 'starts_desc', label: t('sort.startsDesc') },
            ],
          },
        ]}
        hidden={{ perPage: perPage === ADMIN_DEFAULT_PER_PAGE ? undefined : String(perPage) }}
        resetHref="/admin/sessions"
        filtered={filtered}
      >
        <label className={ADMIN_LABEL_CLASS}>
          {t('filters.from')}
          <input
            type="date"
            name="from"
            defaultValue={filter.from ?? ''}
            className={cn(ADMIN_FIELD, filter.from && 'border-primary/60 bg-primary/[0.06]')}
          />
        </label>
        <label className={ADMIN_LABEL_CLASS}>
          {t('filters.to')}
          <input
            type="date"
            name="to"
            defaultValue={filter.to ?? ''}
            className={cn(ADMIN_FIELD, filter.to && 'border-primary/60 bg-primary/[0.06]')}
          />
        </label>
      </AdminListToolbar>

      {rows.length === 0 ? (
        <div
          className={cn(
            ADMIN_PANEL,
            'flex flex-col items-center gap-3 px-6 py-14 text-center text-sm text-muted-foreground',
          )}
        >
          <CalendarClock className="size-8 text-white/20" aria-hidden="true" />
          {t('empty')}
        </div>
      ) : (
        <div className={ADMIN_TABLE_WRAP}>
          <table className="w-full min-w-[980px] text-sm">
            <thead className={ADMIN_THEAD}>
              <tr>
                <th className={ADMIN_TH}>{t('columns.when')}</th>
                <th className={ADMIN_TH}>{t('columns.mindsetter')}</th>
                <th className={ADMIN_TH}>{t('columns.booker')}</th>
                <th className={ADMIN_TH}>{t('columns.duration')}</th>
                <th className={ADMIN_TH}>{t('columns.topic')}</th>
                <th className={ADMIN_TH}>{t('columns.status')}</th>
                <th className={ADMIN_TH}>{t('columns.flags')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.id}
                  className={cn(ADMIN_TR, Number(row.open_reports) > 0 && 'bg-error/[0.04]')}
                >
                  <td className={cn(ADMIN_TD, 'whitespace-nowrap')}>
                    <Link
                      href={`/admin/sessions/${row.id}`}
                      className="font-medium text-primary hover:underline"
                    >
                      {formatAdminDate(row.starts_at, locale) ?? '—'}
                    </Link>
                  </td>
                  <td className={ADMIN_TD}>
                    <PersonCell
                      id={row.mindsetter_id}
                      name={row.mindsetter_name}
                      username={row.mindsetter_username}
                      email={row.mindsetter_email}
                    />
                  </td>
                  <td className={ADMIN_TD}>
                    <PersonCell
                      id={row.booker_id}
                      name={row.booker_name}
                      username={row.booker_username}
                      email={row.booker_email}
                    />
                  </td>
                  <td className={cn(ADMIN_TD, 'whitespace-nowrap text-muted-foreground')}>
                    {t('minutes', { count: row.duration_min ?? 0 })}
                  </td>
                  <td className={cn(ADMIN_TD, 'max-w-[240px]')}>
                    {row.topic ? (
                      <span className="line-clamp-2 break-words">{row.topic}</span>
                    ) : (
                      <span className="text-white/30">—</span>
                    )}
                  </td>
                  <td className={ADMIN_TD}>
                    <SessionStatusPill status={row.status} />
                  </td>
                  <td className={ADMIN_TD}>
                    <span className="flex flex-wrap items-center gap-2">
                      {Number(row.open_reports) > 0 ? (
                        <StatusPill tone="danger">
                          <Flag className="size-3" aria-hidden="true" />
                          {t('flags.openReports', { count: Number(row.open_reports) })}
                        </StatusPill>
                      ) : null}
                      {row.has_review && row.review_rating ? (
                        <RatingStars rating={row.review_rating} />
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
        path="/admin/sessions"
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
