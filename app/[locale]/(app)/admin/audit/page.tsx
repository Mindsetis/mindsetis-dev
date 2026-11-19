import { History } from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { AdminListToolbar } from '@/components/admin/AdminListToolbar';
import { AdminPagination } from '@/components/admin/AdminPagination';
import { AuditList } from '@/components/admin/AuditList';
import { AdminPageHeader } from '@/components/admin/ui';
import { listAuditActors, listAuditPage } from '@/lib/admin/queries';
import { firstParams } from '@/lib/admin/search';
import { adminAuditFilterSchema, AUDIT_GROUPS } from '@/lib/validation/admin';

type AdminAuditPageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** Every team action, newest first, paged; filter by kind of change, admin and person. */
export default async function AdminAuditPage({ params, searchParams }: AdminAuditPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const filter = adminAuditFilterSchema.parse(firstParams(await searchParams));
  const t = await getTranslations('admin.audit');
  const tAdmin = await getTranslations('admin');
  const [{ rows, total, page, perPage, pageCount }, actors] = await Promise.all([
    listAuditPage(filter),
    listAuditActors(),
  ]);
  const params_ = { q: filter.q, group: filter.group, actor: filter.actor };

  return (
    <div className="flex flex-col gap-6">
      <AdminPageHeader
        title={t('title')}
        description={t('description')}
        icon={<History />}
        actions={
          <span className="rounded-full bg-white/[0.06] px-3 py-1.5 text-sm text-foreground ring-1 ring-white/10">
            {total}
          </span>
        }
      />
      <AdminListToolbar
        q={filter.q}
        searchLabel={t('searchLabel')}
        searchPlaceholder={t('searchPlaceholder')}
        filters={[
          {
            name: 'group',
            label: t('filters.group'),
            value: filter.group,
            options: AUDIT_GROUPS.map((group) => ({ value: group, label: t(`groups.${group}`) })),
          },
          {
            name: 'actor',
            label: t('filters.actor'),
            value: filter.actor,
            options: actors.map((actor) => ({ value: actor.id, label: actor.name })),
          },
        ]}
        hidden={{ perPage: String(perPage) }}
        resetHref="/admin/audit"
        filtered={Boolean(filter.q || filter.group || filter.actor)}
      />
      <AuditList entries={rows} locale={locale} />
      <AdminPagination
        path="/admin/audit"
        params={params_}
        page={page}
        pageCount={pageCount}
        perPage={perPage}
        total={total}
      />
      <p className="text-tiny text-muted-foreground">{tAdmin('timezoneNote')}</p>
    </div>
  );
}
