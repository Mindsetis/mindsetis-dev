import { ChevronRight, ExternalLink, Link2, PanelsTopLeft } from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { ADMIN_PANEL, AdminPageHeader, StatusPill } from '@/components/admin/ui';
import { Link } from '@/i18n/navigation';
import { formatAdminDate } from '@/lib/admin/format';
import { listHomeBlocksForAdmin } from '@/lib/admin/queries';
import { HOME_BLOCKS } from '@/lib/home-content/catalog';
import { cn } from '@/lib/utils';

type AdminHomePageProps = { params: Promise<{ locale: string }> };

/**
 * Admin → Home page: the nine blocks of the public home page plus the footer links, each marked
 * "Edited <date>" once an admin changed something there, or "Built-in copy" otherwise.
 */
export default async function AdminHomePage({ params }: AdminHomePageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('admin.home');
  const rows = await listHomeBlocksForAdmin();

  const isEdited = (block: string) => {
    const content = rows.get(block)?.content;
    return Boolean(content && Object.keys(content).length > 0);
  };

  const card = (block: string, href: string, icon: React.ReactNode) => {
    const edited = isEdited(block);
    const row = rows.get(block);
    return (
      <li key={block}>
        <Link
          href={href}
          className={cn(
            ADMIN_PANEL,
            'group flex h-full items-center justify-between gap-4 p-5 outline-none transition-all hover:-translate-y-0.5 hover:ring-white/20 focus-visible:ring-2 focus-visible:ring-ring',
          )}
        >
          <span className="flex min-w-0 items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/[0.14] text-primary [&_svg]:size-5">
              {icon}
            </span>
            <span className="flex min-w-0 flex-col gap-1.5">
              <span className="font-bold text-foreground">{t(`blocks.${block as 'hero'}`)}</span>
              {edited && row ? (
                <StatusPill tone="info">
                  {t('edited', { date: formatAdminDate(row.updatedAt, locale) ?? '' })}
                </StatusPill>
              ) : (
                <StatusPill tone="muted">{t('builtIn')}</StatusPill>
              )}
            </span>
          </span>
          <ChevronRight
            className="size-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </Link>
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-8">
      <AdminPageHeader
        title={t('title')}
        description={t('description')}
        icon={<PanelsTopLeft />}
        actions={
          <Link
            href="/"
            target="_blank"
            className="inline-flex h-10 items-center gap-2 rounded-lg px-4 text-sm font-medium text-foreground ring-1 ring-white/15 transition-colors hover:bg-white/[0.06] hover:ring-white/30"
          >
            {t('openSite')}
            <ExternalLink className="size-4" aria-hidden="true" />
          </Link>
        }
      />

      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 min-[118rem]:grid-cols-4">
        {HOME_BLOCKS.map((block, index) =>
          card(
            block,
            `/admin/home/${block}`,
            <span className="text-[15px] font-bold">{index + 1}</span>,
          ),
        )}
        {card('links', '/admin/home/links', <Link2 />)}
      </ul>
    </div>
  );
}
