import { ExternalLink, Inbox, UserRound } from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { AdminExportButtons } from '@/components/admin/AdminExportButtons';
import { AdminListToolbar } from '@/components/admin/AdminListToolbar';
import { AdminPagination } from '@/components/admin/AdminPagination';
import { CatalogRequestStatusSelect } from '@/components/admin/CatalogRequestStatusSelect';
import { ADMIN_PANEL, AdminPageHeader, type PillTone, StatusPill } from '@/components/admin/ui';
import { Link } from '@/i18n/navigation';
import { formatAdminDate } from '@/lib/admin/format';
import { countCatalogRequestStatuses, listCatalogRequests } from '@/lib/admin/queries';
import { adminHref, firstParams } from '@/lib/admin/search';
import { cn } from '@/lib/utils';
import {
  adminRequestsFilterSchema,
  CATALOG_REQUEST_STATUSES,
  type CatalogRequestStatus,
} from '@/lib/validation/admin';

type AdminRequestsPageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** Amber waits for someone, blue is being handled, teal is answered. */
const STATUS_TONE: Record<CatalogRequestStatus, PillTone> = {
  new: 'warning',
  in_progress: 'info',
  done: 'success',
};

const STATUS_BAR: Record<CatalogRequestStatus, string> = {
  new: 'before:bg-[#f5b74f]',
  in_progress: 'before:bg-primary',
  done: 'before:bg-success',
};

/** Hosts whose links open from the admin page; anything else is shown as text. */
const SOCIAL_HOSTS = ['linkedin.com', 'instagram.com'];

/**
 * The social profile as a link only when it is an http(s) URL on LinkedIn or Instagram (checked
 * here at render, not only at write time). An @handle or any other site stays plain text, so the
 * public form can't put a clickable look-alike link in front of an admin (security review
 * 18.11.2026).
 */
function socialHref(value: string): string | null {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const known = SOCIAL_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`));
    return (url.protocol === 'https:' || url.protocol === 'http:') && known ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * "Didn't find what you're looking for?" requests from the bottom of the catalog (18.11.2026),
 * newest first, with their status. Nobody is emailed — the team answers by email or on the
 * sender's social profile.
 */
export default async function AdminRequestsPage({ params, searchParams }: AdminRequestsPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const filter = adminRequestsFilterSchema.parse(firstParams(await searchParams));
  const { status } = filter;
  // Filters shared by the tabs, the pager, the toolbar and the export (no page / perPage / status).
  const baseParams = { q: filter.q, sender: filter.sender, lang: filter.lang };
  const keep = { ...baseParams, perPage: String(filter.perPage) };

  const t = await getTranslations('admin.requests');
  const tList = await getTranslations('admin.list');
  const tAdmin = await getTranslations('admin');
  const [{ rows: requests, total, page, perPage, pageCount }, counts] = await Promise.all([
    listCatalogRequests(filter, filter),
    countCatalogRequestStatuses(filter),
  ]);

  const tabs: { value: CatalogRequestStatus | undefined; label: string; count: number }[] = [
    { value: undefined, label: t('all'), count: counts.all },
    ...CATALOG_REQUEST_STATUSES.map((value) => ({
      value,
      label: t(`status.${value}`),
      count: counts[value],
    })),
  ];

  return (
    <div className="flex flex-col gap-6">
      <AdminPageHeader
        title={t('title')}
        description={t('description')}
        icon={<Inbox />}
        actions={<AdminExportButtons list="requests" params={{ ...baseParams, status }} />}
      />

      <AdminListToolbar
        q={filter.q}
        searchPlaceholder={t('searchPlaceholder')}
        filters={[
          {
            name: 'sender',
            label: t('filters.sender'),
            value: filter.sender,
            options: [
              { value: 'guest', label: t('sender.guest') },
              { value: 'account', label: t('sender.account') },
            ],
          },
          {
            name: 'lang',
            label: t('filters.language'),
            value: filter.lang,
            options: [
              { value: 'en', label: tList('language.en') },
              { value: 'es', label: tList('language.es') },
            ],
          },
        ]}
        hidden={{ status, perPage: String(perPage) }}
        resetHref={adminHref('/admin/requests', { status })}
        filtered={Boolean(filter.q || filter.sender || filter.lang)}
      />

      <nav
        className={cn(
          ADMIN_PANEL,
          '-mx-4 flex w-auto gap-1 overflow-x-auto rounded-none p-1.5 sm:mx-0 sm:w-fit sm:rounded-2xl',
        )}
      >
        {tabs.map((tab) => {
          const active = tab.value === status;
          const waiting = tab.value === 'new' && tab.count > 0;
          return (
            <Link
              key={tab.label}
              href={adminHref('/admin/requests', { ...keep, status: tab.value })}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex shrink-0 items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-colors',
                active
                  ? 'bg-white/[0.1] text-foreground ring-1 ring-white/15'
                  : 'text-muted-foreground hover:bg-white/[0.04] hover:text-foreground',
              )}
            >
              {tab.label}
              <span
                className={cn(
                  'min-w-6 rounded-full px-1.5 py-0.5 text-center text-[11px] font-bold',
                  waiting ? 'bg-[#f5b74f] text-black' : 'bg-white/[0.08] text-muted-foreground',
                )}
              >
                {tab.count}
              </span>
            </Link>
          );
        })}
      </nav>

      {requests.length === 0 ? (
        <div
          className={cn(
            ADMIN_PANEL,
            'flex flex-col items-center gap-3 px-6 py-14 text-center text-sm text-muted-foreground',
          )}
        >
          <Inbox className="size-8 text-white/20" aria-hidden="true" />
          {t('empty')}
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-4 min-[118rem]:grid-cols-2">
          {requests.map((request) => {
            const social = request.socialProfile;
            const href = social ? socialHref(social) : null;
            return (
              <li
                key={request.id}
                className={cn(
                  ADMIN_PANEL,
                  'relative flex flex-col gap-5 overflow-hidden p-5 pl-6 sm:p-6 sm:pl-7',
                  'before:absolute before:inset-y-0 before:left-0 before:w-1',
                  STATUS_BAR[request.status],
                )}
              >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={`mailto:${request.email}`}
                        className="text-base font-bold break-all text-foreground hover:underline"
                      >
                        {request.email}
                      </a>
                      <StatusPill tone={STATUS_TONE[request.status]}>
                        {t(`status.${request.status}`)}
                      </StatusPill>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span className="rounded-md bg-white/[0.06] px-2 py-0.5 text-foreground/80">
                        {t(request.userId ? 'sender.account' : 'sender.guest')}
                      </span>
                      <span>{formatAdminDate(request.createdAt, locale)}</span>
                      <span className="uppercase">{request.locale}</span>
                      {request.userId ? (
                        <Link
                          href={`/admin/users/${request.userId}`}
                          className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                        >
                          <UserRound className="size-3.5" aria-hidden="true" />
                          {t('openUser')}
                        </Link>
                      ) : null}
                    </div>
                  </div>
                  <CatalogRequestStatusSelect requestId={request.id} status={request.status} />
                </div>

                <p className="rounded-xl bg-white/[0.03] p-4 text-sm break-words whitespace-pre-line text-foreground/90">
                  {request.request}
                </p>

                <dl className="grid grid-cols-1 gap-3 text-sm md:grid-cols-2">
                  <div className="flex flex-col gap-1">
                    <dt className="text-[11px] font-bold tracking-[0.12em] text-muted-foreground uppercase">
                      {t('fields.social')}
                    </dt>
                    <dd className="break-all">
                      {social ? (
                        href ? (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer nofollow"
                            className="inline-flex items-center gap-1 text-primary hover:underline"
                          >
                            {social}
                            <ExternalLink className="size-3.5 shrink-0" aria-hidden="true" />
                          </a>
                        ) : (
                          social
                        )
                      ) : (
                        <span className="text-white/30">—</span>
                      )}
                    </dd>
                  </div>
                  <div className="flex flex-col gap-1">
                    <dt className="text-[11px] font-bold tracking-[0.12em] text-muted-foreground uppercase">
                      {t('fields.context')}
                    </dt>
                    <dd className="break-all">
                      {request.catalogContext ? (
                        <Link
                          href={request.catalogContext}
                          target="_blank"
                          className="inline-flex items-center gap-1 text-primary hover:underline"
                        >
                          {request.catalogContext === '/explore'
                            ? t('allCatalog')
                            : request.catalogContext}
                          <ExternalLink className="size-3.5 shrink-0" aria-hidden="true" />
                        </Link>
                      ) : (
                        <span className="text-white/30">—</span>
                      )}
                    </dd>
                  </div>
                </dl>
              </li>
            );
          })}
        </ul>
      )}

      <AdminPagination
        path="/admin/requests"
        params={{ ...baseParams, status }}
        page={page}
        pageCount={pageCount}
        perPage={perPage}
        total={total}
      />

      <p className="text-tiny text-muted-foreground">{tAdmin('timezoneNote')}</p>
    </div>
  );
}
