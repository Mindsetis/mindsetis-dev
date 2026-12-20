import { Megaphone, UserRound } from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { AdminExportButtons } from '@/components/admin/AdminExportButtons';
import { AdminListToolbar } from '@/components/admin/AdminListToolbar';
import { AdminPagination } from '@/components/admin/AdminPagination';
import { AmbassadorDecision } from '@/components/admin/AmbassadorDecision';
import { ADMIN_PANEL, AdminPageHeader, type PillTone, StatusPill } from '@/components/admin/ui';
import { Link } from '@/i18n/navigation';
import { formatAdminDate } from '@/lib/admin/format';
import { countAmbassadorStatuses, listAmbassadorApplications } from '@/lib/admin/queries';
import { adminHref, firstParams } from '@/lib/admin/search';
import { cn } from '@/lib/utils';
import {
  adminAmbassadorsFilterSchema,
  AMBASSADOR_STATUSES,
  type AmbassadorStatus,
} from '@/lib/validation/admin';

type AdminAmbassadorsPageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** One colour per application status: amber waits for a decision, teal yes, red no. */
const STATUS_TONE: Record<AmbassadorStatus, PillTone> = {
  new: 'warning',
  reviewed: 'info',
  approved: 'success',
  rejected: 'danger',
};

const STATUS_BAR: Record<AmbassadorStatus, string> = {
  new: 'before:bg-[#f5b74f]',
  reviewed: 'before:bg-primary',
  approved: 'before:bg-success',
  rejected: 'before:bg-error/70',
};

/** Ambassador applications from the home-page form, newest first, with their status. */
export default async function AdminAmbassadorsPage({
  params,
  searchParams,
}: AdminAmbassadorsPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const filter = adminAmbassadorsFilterSchema.parse(firstParams(await searchParams));
  const { status } = filter;
  // Filters shared by the tabs, the pager, the toolbar and the export (no page / perPage / status).
  const baseParams = { q: filter.q, type: filter.type };
  const keep = { ...baseParams, perPage: String(filter.perPage) };

  const t = await getTranslations('admin.ambassadors');
  const tAdmin = await getTranslations('admin');
  const [{ rows: applications, total, page, perPage, pageCount }, counts] = await Promise.all([
    listAmbassadorApplications(filter, filter),
    countAmbassadorStatuses(filter),
  ]);

  const tabs: { value: AmbassadorStatus | undefined; label: string; count: number }[] = [
    { value: undefined, label: t('all'), count: counts.all },
    ...AMBASSADOR_STATUSES.map((value) => ({
      value,
      label: t(`status.${value}`),
      count: counts[value],
    })),
  ];

  const answer = (text: string | null) =>
    text?.trim() ? text : <span className="text-white/30">{t('noAnswer')}</span>;

  return (
    <div className="flex flex-col gap-6">
      <AdminPageHeader
        title={t('title')}
        description={t('description')}
        icon={<Megaphone />}
        actions={<AdminExportButtons list="ambassadors" params={{ ...baseParams, status }} />}
      />

      <AdminListToolbar
        q={filter.q}
        searchPlaceholder={t('searchPlaceholder')}
        filters={[
          {
            name: 'type',
            label: t('filters.type'),
            value: filter.type,
            options: (['guest', 'member', 'mindsetter'] as const).map((value) => ({
              value,
              label: t(`applicant.${value}`),
            })),
          },
        ]}
        hidden={{ status, perPage: String(perPage) }}
        resetHref={adminHref('/admin/ambassadors', { status })}
        filtered={Boolean(filter.q || filter.type)}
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
              href={adminHref('/admin/ambassadors', { ...keep, status: tab.value })}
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

      {applications.length === 0 ? (
        <div
          className={cn(
            ADMIN_PANEL,
            'flex flex-col items-center gap-3 px-6 py-14 text-center text-sm text-muted-foreground',
          )}
        >
          <Megaphone className="size-8 text-white/20" aria-hidden="true" />
          {t('empty')}
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-4 min-[118rem]:grid-cols-2">
          {applications.map((application) => (
            <li
              key={application.id}
              className={cn(
                ADMIN_PANEL,
                'relative flex flex-col gap-5 overflow-hidden p-5 pl-6 sm:p-6 sm:pl-7',
                'before:absolute before:inset-y-0 before:left-0 before:w-1',
                STATUS_BAR[application.status],
              )}
            >
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                  <span
                    className="flex size-11 shrink-0 items-center justify-center rounded-full bg-white/[0.07] text-sm font-bold text-foreground uppercase ring-1 ring-white/10"
                    aria-hidden="true"
                  >
                    {application.firstName.charAt(0)}
                    {application.lastName.charAt(0)}
                  </span>
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-base font-bold break-words">
                        {application.firstName} {application.lastName}
                      </p>
                      <StatusPill tone={STATUS_TONE[application.status]}>
                        {t(`status.${application.status}`)}
                      </StatusPill>
                    </div>
                    <p className="text-sm break-all text-muted-foreground">{application.email}</p>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span className="rounded-md bg-white/[0.06] px-2 py-0.5 text-foreground/80">
                        {t(`applicant.${application.applicantType as 'guest'}`)}
                      </span>
                      <span>{formatAdminDate(application.createdAt, locale)}</span>
                      {application.userId ? (
                        <Link
                          href={`/admin/users/${application.userId}`}
                          className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                        >
                          <UserRound className="size-3.5" aria-hidden="true" />
                          {t('openUser')}
                        </Link>
                      ) : null}
                    </div>
                  </div>
                </div>
                <AmbassadorDecision
                  applicationId={application.id}
                  status={application.status}
                  name={`${application.firstName} ${application.lastName}`.trim()}
                  firstName={application.firstName}
                  email={application.email}
                  hasAccount={Boolean(application.userId)}
                />
              </div>
              <dl className="grid grid-cols-1 gap-3 text-sm md:grid-cols-3">
                {(
                  [
                    ['eventExperience', application.eventExperience],
                    ['communities', application.communities],
                    ['communitiesFeedback', application.communitiesFeedback],
                  ] as const
                ).map(([key, value]) => (
                  <div key={key} className="flex flex-col gap-2 rounded-xl bg-white/[0.03] p-4">
                    <dt className="text-[11px] font-bold tracking-[0.12em] text-muted-foreground uppercase">
                      {t(`questions.${key}`)}
                    </dt>
                    <dd className="break-words whitespace-pre-line text-foreground/90">
                      {answer(value)}
                    </dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      )}

      <AdminPagination
        path="/admin/ambassadors"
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
