import { ArrowDownUp } from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { CatalogOrderEditor } from '@/components/admin/CatalogOrderEditor';
import { AdminPageHeader } from '@/components/admin/ui';
import { requireAdminPermission } from '@/lib/admin/access';
import { listCatalogPins } from '@/lib/admin/queries';

type AdminCatalogOrderPageProps = { params: Promise<{ locale: string }> };

/**
 * Admin → Catalog order (`site.edit`: admin, manager): who comes first on the All tab of Explore,
 * separately for Mindsetters and Members. Everyone else keeps the usual order.
 */
export default async function AdminCatalogOrderPage({ params }: AdminCatalogOrderPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  await requireAdminPermission('site.edit');
  const t = await getTranslations('admin.catalogOrder');
  const [mindsetter, member] = await Promise.all([
    listCatalogPins('mindsetter'),
    listCatalogPins('member'),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <AdminPageHeader title={t('title')} description={t('description')} icon={<ArrowDownUp />} />
      <CatalogOrderEditor initial={{ mindsetter, member }} />
    </div>
  );
}
