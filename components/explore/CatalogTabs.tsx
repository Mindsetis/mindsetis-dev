import { useTranslations } from 'next-intl';

import { NotYetAvailable } from '@/components/ui/not-yet-available';
import { Link } from '@/i18n/navigation';
import { catalogHref } from '@/lib/catalog/params';
import type { CatalogFilters, CatalogTab } from '@/lib/catalog/types';
import { cn } from '@/lib/utils';

type CatalogTabsProps = {
  tab: CatalogTab;
  filters: CatalogFilters;
};

const TAB_BASE =
  'inline-flex h-10 shrink-0 items-center gap-2 rounded-full border px-4 text-base font-bold whitespace-nowrap transition-colors md:h-auto md:rounded-none md:border-0 md:border-b-2 md:px-0 md:pb-2 md:font-display md:text-m md:font-normal';

/**
 * All | Mindsetters | Members | Events — Figma tab row of the desktop catalog frames (Cal Sans 22
 * labels, the active one underlined) and the pill row of `MC · Catalog All` (mobile, no
 * counters — the frames only show one stray badge). Tabs are links (filters ride along via `catalogHref`); Events has no data yet, so
 * it explains itself instead.
 */
export function CatalogTabs({ tab, filters }: CatalogTabsProps) {
  const t = useTranslations('explore.tabs');
  const items: { id: CatalogTab; label: string }[] = [
    { id: 'all', label: t('all') },
    { id: 'mindsetters', label: t('mindsetters') },
    { id: 'members', label: t('members') },
  ];
  const idle = cn(
    TAB_BASE,
    'border-border text-muted-foreground hover:border-foreground hover:text-foreground md:border-transparent md:hover:border-transparent',
  );

  return (
    <nav
      aria-label={t('label')}
      className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6 md:mx-0 md:gap-8 md:overflow-visible md:px-0 md:pb-0"
    >
      {items.map(({ id, label }) => {
        const active = id === tab;
        return (
          <Link
            key={id}
            href={catalogHref(id, filters)}
            aria-current={active ? 'page' : undefined}
            className={cn(
              active
                ? cn(
                    TAB_BASE,
                    'border-primary bg-primary text-primary-foreground md:bg-transparent md:text-foreground',
                  )
                : idle,
            )}
          >
            {label}
          </Link>
        );
      })}
      <NotYetAvailable feature="events" className="shrink-0 rounded-full md:rounded-none">
        <span className={idle}>{t('events')}</span>
      </NotYetAvailable>
    </nav>
  );
}
