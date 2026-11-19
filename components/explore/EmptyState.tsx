import { useTranslations } from 'next-intl';

import { Link } from '@/i18n/navigation';
import { catalogHref } from '@/lib/catalog/params';
import type { CatalogTab } from '@/lib/catalog/types';

type EmptyStateProps = {
  tab: CatalogTab;
  /** A search or a filter is active — offer to clear it. */
  filtered: boolean;
};

/** No people to show (not in Figma): says so and, when a filter caused it, how to undo that. */
export function EmptyState({ tab, filtered }: EmptyStateProps) {
  const t = useTranslations('explore.empty');
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-border/60 bg-card px-6 py-16 text-center">
      <h2 className="font-display text-m text-foreground">
        {filtered ? t('filteredTitle') : t('plainTitle')}
      </h2>
      <p className="max-w-[420px] text-sm text-muted-foreground">
        {filtered ? t('filteredBody') : t('plainBody')}
      </p>
      {filtered ? (
        <Link
          href={catalogHref(tab)}
          className="mt-2 inline-flex h-12 items-center rounded-lg border border-border px-6 text-base font-bold text-foreground transition-colors hover:border-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {t('clear')}
        </Link>
      ) : null}
    </div>
  );
}
