import { Inbox, ListChecks, Mail, Newspaper } from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import type { ReactNode } from 'react';

import { AdminExportButtons } from '@/components/admin/AdminExportButtons';
import { AdminListToolbar, type AdminToolbarFilter } from '@/components/admin/AdminListToolbar';
import { AdminPagination } from '@/components/admin/AdminPagination';
import {
  ADMIN_PANEL,
  ADMIN_TD,
  ADMIN_TH,
  ADMIN_THEAD,
  ADMIN_TR,
  AdminPageHeader,
  AdminPanelHeading,
  type PillTone,
  StatusPill,
} from '@/components/admin/ui';
import { Link } from '@/i18n/navigation';
import { formatAdminDate } from '@/lib/admin/format';
import { countContactLists, listContacts } from '@/lib/admin/queries';
import { adminHref, firstParams } from '@/lib/admin/search';
import { cn } from '@/lib/utils';
import {
  adminContactsFilterSchema,
  CONTACT_TABS,
  type ContactTab,
  LEAD_STATUSES,
  type LeadStatus,
} from '@/lib/validation/admin';

type AdminContactsPageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** Each list gets its own icon and colour so the tabs don't blend into one. */
const LIST_LOOK: Record<ContactTab, { icon: ReactNode; tone: PillTone }> = {
  leads: { icon: <Inbox />, tone: 'info' },
  newsletter: { icon: <Newspaper />, tone: 'success' },
  waitlist: { icon: <ListChecks />, tone: 'muted' },
};

/** Grey: only the email; amber: stuck before confirming; blue: confirmed; teal: done. */
const LEAD_TONE: Record<LeadStatus, PillTone> = {
  no_account: 'muted',
  unconfirmed: 'warning',
  confirmed: 'info',
  completed: 'success',
};

/**
 * Leads, newsletter subscribers and the pre-launch waitlist: one tab each (`?list=`), paged and
 * searchable on the server, each exportable to Excel / CSV with the current search and filter.
 */
export default async function AdminContactsPage({ params, searchParams }: AdminContactsPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const filter = adminContactsFilterSchema.parse(firstParams(await searchParams));
  const { list } = filter;
  const t = await getTranslations('admin.contacts');
  const tList = await getTranslations('admin.list');
  const tAdmin = await getTranslations('admin');
  const [data, counts] = await Promise.all([listContacts(filter, filter), countContactLists()]);

  // The list's own filter: leads -> registration status, newsletter -> language, waitlist -> none.
  const filters: AdminToolbarFilter[] =
    list === 'leads'
      ? [
          {
            name: 'status',
            label: t('filters.status'),
            value: filter.status,
            options: LEAD_STATUSES.map((status) => ({
              value: status,
              label: t(`leadStatus.${status}`),
            })),
          },
        ]
      : list === 'newsletter'
        ? [
            {
              name: 'lang',
              label: t('filters.language'),
              value: filter.lang,
              options: [
                { value: 'en', label: tList('language.en') },
                { value: 'es', label: tList('language.es') },
              ],
            },
          ]
        : [];
  const baseParams = {
    list,
    q: filter.q,
    status: list === 'leads' ? filter.status : undefined,
    lang: list === 'newsletter' ? filter.lang : undefined,
  };
  const look = LIST_LOOK[list];

  return (
    <div className="flex flex-col gap-6">
      <AdminPageHeader title={t('title')} description={t('description')} icon={<Mail />} />

      <nav
        aria-label={t('listsLabel')}
        className={cn(
          ADMIN_PANEL,
          '-mx-4 flex w-auto gap-1 overflow-x-auto rounded-none p-1.5 sm:mx-0 sm:w-fit sm:rounded-2xl',
        )}
      >
        {CONTACT_TABS.map((tab) => {
          const active = tab === list;
          return (
            <Link
              key={tab}
              href={adminHref('/admin/contacts', {
                list: tab === 'leads' ? undefined : tab,
                perPage: filter.perPage,
              })}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex shrink-0 items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-colors',
                active
                  ? 'bg-white/[0.1] text-foreground ring-1 ring-white/15'
                  : 'text-muted-foreground hover:bg-white/[0.04] hover:text-foreground',
              )}
            >
              {t(`lists.${tab}.title`)}
              <span className="min-w-6 rounded-full bg-white/[0.08] px-1.5 py-0.5 text-center text-[11px] font-bold text-muted-foreground">
                {counts[tab]}
              </span>
            </Link>
          );
        })}
      </nav>

      <AdminListToolbar
        q={filter.q}
        searchPlaceholder={
          list === 'waitlist' ? t('searchPlaceholderWaitlist') : t('searchPlaceholder')
        }
        filters={filters}
        hidden={{ list, perPage: String(data.perPage) }}
        resetHref={adminHref('/admin/contacts', { list, perPage: data.perPage })}
        filtered={Boolean(filter.q || baseParams.status || baseParams.lang)}
      />

      <section className={cn(ADMIN_PANEL, 'flex flex-col overflow-hidden')}>
        <div className="p-5 sm:p-6">
          <AdminPanelHeading
            icon={look.icon}
            tone={look.tone}
            title={
              <span className="flex items-center gap-2">
                {t(`lists.${list}.title`)}
                <span className="rounded-full bg-white/[0.08] px-2.5 py-0.5 text-xs font-medium text-foreground">
                  {data.total}
                </span>
              </span>
            }
            hint={t(`lists.${list}.hint`)}
            aside={data.total > 0 ? <AdminExportButtons list={list} params={baseParams} /> : null}
          />
        </div>

        {data.rows.length === 0 ? (
          <p className="border-t border-white/[0.06] px-6 py-10 text-center text-sm text-muted-foreground">
            {t('empty')}
          </p>
        ) : (
          <div className="overflow-x-auto border-t border-white/[0.06]">
            <table className="w-full min-w-[560px] text-sm">
              <thead className={ADMIN_THEAD}>
                <tr>
                  {data.columns.map((column) => (
                    <th key={column} className={ADMIN_TH}>
                      {t(`columns.${column as 'email'}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row, rowIndex) => (
                  <tr key={`${row.email}-${rowIndex}`} className={ADMIN_TR}>
                    {data.columns.map((column) => {
                      const value = row[column] ?? '';
                      if (column === 'status' && list === 'leads') {
                        const status = value as LeadStatus;
                        return (
                          <td key={column} className={cn(ADMIN_TD, 'whitespace-nowrap')}>
                            <StatusPill tone={LEAD_TONE[status] ?? 'muted'}>
                              {t(`leadStatus.${status}`)}
                            </StatusPill>
                          </td>
                        );
                      }
                      if (column === 'email' && row.user_id) {
                        // The lead has an account: open that person's card.
                        return (
                          <td key={column} className={cn(ADMIN_TD, 'break-all')}>
                            <Link
                              href={`/admin/users/${row.user_id}`}
                              className="font-medium text-foreground hover:text-primary hover:underline"
                            >
                              {value}
                            </Link>
                          </td>
                        );
                      }
                      const text =
                        column === 'created_at' || column === 'signed_up_at'
                          ? formatAdminDate(value, locale)
                          : value;
                      return (
                        <td
                          key={column}
                          className={cn(
                            ADMIN_TD,
                            'break-all',
                            column === 'email' && 'font-medium text-foreground',
                            (column === 'created_at' || column === 'signed_up_at') &&
                              'whitespace-nowrap text-muted-foreground',
                            !text && 'text-white/30',
                          )}
                        >
                          {text || '—'}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <AdminPagination
        path="/admin/contacts"
        params={baseParams}
        page={data.page}
        pageCount={data.pageCount}
        perPage={data.perPage}
        total={data.total}
      />

      <p className="text-tiny text-muted-foreground">{tAdmin('timezoneNote')}</p>
    </div>
  );
}
