import { ChevronLeft, ChevronRight } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { AdminPerPageSelect } from '@/components/admin/AdminPerPageSelect';
import { Link } from '@/i18n/navigation';
import { adminHref } from '@/lib/admin/search';
import { cn } from '@/lib/utils';
import { ADMIN_DEFAULT_PER_PAGE } from '@/lib/validation/admin';

const PAGER_LINK =
  'inline-flex h-10 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-foreground ring-1 ring-white/15 transition-colors hover:bg-white/[0.06] hover:ring-white/30';

/**
 * Server-rendered pager for every admin list: Previous / Next, "Page X of Y", the total and a
 * per-page select (25 / 50 / 100). All state is in the URL (`page`, `perPage` + the list's own
 * filters in `params`), so it works without JS and the links are shareable.
 *
 * `params` = the list's current filters WITHOUT `page` / `perPage`. Changing the per-page select
 * submits them as hidden inputs and starts again from page 1.
 */
export async function AdminPagination({
  path,
  params,
  page,
  pageCount,
  perPage,
  total,
}: {
  path: string;
  params: Record<string, string | undefined>;
  page: number;
  pageCount: number;
  perPage: number;
  total: number;
}) {
  const t = await getTranslations('admin.list');
  const hrefFor = (target: number) =>
    adminHref(path, {
      ...params,
      perPage: perPage === ADMIN_DEFAULT_PER_PAGE ? undefined : perPage,
      page: target > 1 ? target : undefined,
    });
  const from = total === 0 ? 0 : (page - 1) * perPage + 1;
  const to = Math.min(total, page * perPage);

  return (
    <nav
      aria-label={t('paginationLabel')}
      className="flex flex-col gap-3 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
    >
      <p className="text-muted-foreground">{t('showing', { from, to, total })}</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <form method="get" className="flex items-center gap-2">
          {Object.entries(params).map(([name, value]) =>
            value ? <input key={name} type="hidden" name={name} value={value} /> : null,
          )}
          <AdminPerPageSelect perPage={perPage} label={t('perPage')} applyLabel={t('apply')} />
        </form>
        <div className="flex items-center gap-3">
          <Link
            href={hrefFor(page - 1)}
            aria-disabled={page <= 1}
            tabIndex={page <= 1 ? -1 : undefined}
            className={cn(PAGER_LINK, page <= 1 && 'pointer-events-none opacity-40')}
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
            {t('previous')}
          </Link>
          <span className="text-muted-foreground">{t('pageOf', { page, pages: pageCount })}</span>
          <Link
            href={hrefFor(page + 1)}
            aria-disabled={page >= pageCount}
            tabIndex={page >= pageCount ? -1 : undefined}
            className={cn(PAGER_LINK, page >= pageCount && 'pointer-events-none opacity-40')}
          >
            {t('next')}
            <ChevronRight className="size-4" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </nav>
  );
}
