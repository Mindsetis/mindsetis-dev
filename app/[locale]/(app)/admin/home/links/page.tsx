import { ArrowLeft, Link2 } from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { SiteLinksForm } from '@/components/admin/home/SiteLinksForm';
import { AdminPageHeader } from '@/components/admin/ui';
import { GuardedLink } from '@/components/dashboard/GuardedLink';
import { listHomeBlocksForAdmin } from '@/lib/admin/queries';
import { SOCIAL_LINKS } from '@/lib/config/brand-links';
import { type SiteLinks, SOCIAL_LINK_KEYS } from '@/lib/home-content/catalog';

type AdminHomeLinksPageProps = { params: Promise<{ locale: string }> };

/** Admin → Home page → Footer links: the four social links every page's footer shows. */
export default async function AdminHomeLinksPage({ params }: AdminHomeLinksPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('admin.home');
  const saved = ((await listHomeBlocksForAdmin()).get('links')?.content ?? {}) as SiteLinks;

  const values = Object.fromEntries(
    SOCIAL_LINK_KEYS.map((key) => [key, saved[key] ?? '']),
  ) as Record<(typeof SOCIAL_LINK_KEYS)[number], string>;

  return (
    <div className="flex flex-col gap-6">
      <GuardedLink
        href="/admin/home"
        className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-primary"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        {t('editor.back')}
      </GuardedLink>
      <AdminPageHeader title={t('blocks.links')} icon={<Link2 />} />
      <SiteLinksForm values={values} builtIn={SOCIAL_LINKS} />
    </div>
  );
}
