import { Star } from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { AdminExportButtons } from '@/components/admin/AdminExportButtons';
import { AdminListToolbar } from '@/components/admin/AdminListToolbar';
import { AdminPagination } from '@/components/admin/AdminPagination';
import { ReviewHideButton } from '@/components/admin/ReviewHideButton';
import { PersonCell, RatingStars } from '@/components/admin/session-ui';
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
import { listAdminReviews } from '@/lib/admin/sessions-queries';
import { cn } from '@/lib/utils';
import { ADMIN_DEFAULT_PER_PAGE } from '@/lib/validation/admin';
import { adminReviewsFilterSchema } from '@/lib/validation/admin-sessions';

type AdminReviewsPageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** Reviews of finished sessions, newest first; the team can hide / restore each one. */
export default async function AdminReviewsPage({ params, searchParams }: AdminReviewsPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const filter = adminReviewsFilterSchema.parse(firstParams(await searchParams));
  const t = await getTranslations('admin.reviews');
  const tAdmin = await getTranslations('admin');
  const { rows, total, page, perPage, pageCount } = await listAdminReviews(filter, filter);
  const listParams = { q: filter.q, visibility: filter.visibility, rating: filter.rating };

  return (
    <div className="flex flex-col gap-6">
      <AdminPageHeader
        title={t('title')}
        description={t('description')}
        icon={<Star />}
        actions={
          <>
            <span className="self-center rounded-full bg-white/[0.06] px-3 py-1.5 text-sm text-foreground ring-1 ring-white/10">
              {t('count', { count: total })}
            </span>
            <AdminExportButtons list="reviews" params={listParams} />
          </>
        }
      />

      <AdminListToolbar
        q={filter.q}
        searchLabel={t('searchLabel')}
        searchPlaceholder={t('searchPlaceholder')}
        filters={[
          {
            name: 'visibility',
            label: t('filters.visibility'),
            value: filter.visibility,
            options: [
              { value: 'visible', label: t('visibility.visible') },
              { value: 'hidden', label: t('visibility.hidden') },
            ],
          },
          {
            name: 'rating',
            label: t('filters.rating'),
            value: filter.rating,
            options: ['5', '4', '3', '2', '1'].map((value) => ({
              value,
              label: t('stars', { count: Number(value) }),
            })),
          },
        ]}
        hidden={{ perPage: perPage === ADMIN_DEFAULT_PER_PAGE ? undefined : String(perPage) }}
        resetHref="/admin/reviews"
        filtered={Object.values(listParams).some(Boolean)}
      />

      {rows.length === 0 ? (
        <div
          className={cn(
            ADMIN_PANEL,
            'flex flex-col items-center gap-3 px-6 py-14 text-center text-sm text-muted-foreground',
          )}
        >
          <Star className="size-8 text-white/20" aria-hidden="true" />
          {t('empty')}
        </div>
      ) : (
        <div className={ADMIN_TABLE_WRAP}>
          <table className="w-full min-w-[980px] text-sm">
            <thead className={ADMIN_THEAD}>
              <tr>
                <th className={ADMIN_TH}>{t('columns.date')}</th>
                <th className={ADMIN_TH}>{t('columns.rating')}</th>
                <th className={ADMIN_TH}>{t('columns.review')}</th>
                <th className={ADMIN_TH}>{t('columns.author')}</th>
                <th className={ADMIN_TH}>{t('columns.mindsetter')}</th>
                <th className={ADMIN_TH}>{t('columns.status')}</th>
                <th className={ADMIN_TH}>
                  <span className="sr-only">{t('columns.actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className={cn(ADMIN_TR, row.is_hidden && 'bg-error/[0.04]')}>
                  <td className={cn(ADMIN_TD, 'whitespace-nowrap')}>
                    <Link
                      href={`/admin/sessions/${row.session_id}`}
                      className="font-medium text-primary hover:underline"
                    >
                      {formatAdminDate(row.created_at, locale)}
                    </Link>
                  </td>
                  <td className={ADMIN_TD}>
                    <RatingStars rating={row.rating} />
                  </td>
                  <td className={cn(ADMIN_TD, 'max-w-[360px]')}>
                    {row.body ? (
                      <span className="line-clamp-4 break-words whitespace-pre-line">
                        {row.body}
                      </span>
                    ) : (
                      <span className="text-white/30">—</span>
                    )}
                  </td>
                  <td className={ADMIN_TD}>
                    <PersonCell
                      id={row.author_id}
                      name={row.author_name}
                      username={row.author_username}
                      email={row.author_email}
                    />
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
                    <span className="flex flex-col gap-1">
                      <StatusPill tone={row.is_hidden ? 'danger' : 'success'}>
                        {t(row.is_hidden ? 'visibility.hidden' : 'visibility.visible')}
                      </StatusPill>
                      {row.is_hidden && row.hidden_reason ? (
                        <span className="line-clamp-2 max-w-[200px] text-xs break-words text-muted-foreground">
                          {row.hidden_reason}
                        </span>
                      ) : null}
                    </span>
                  </td>
                  <td className={cn(ADMIN_TD, 'text-right')}>
                    <ReviewHideButton reviewId={row.id} hidden={row.is_hidden} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <AdminPagination
        path="/admin/reviews"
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
