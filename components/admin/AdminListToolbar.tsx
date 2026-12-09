import { Search, SlidersHorizontal } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

import { ADMIN_FIELD, ADMIN_PANEL } from '@/components/admin/ui';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';

export const ADMIN_LABEL_CLASS =
  'flex flex-col gap-1.5 text-[11px] font-bold tracking-[0.12em] text-muted-foreground uppercase';

export type AdminToolbarFilter = {
  name: string;
  label: string;
  value: string | undefined;
  options: { value: string; label: string }[];
};

/**
 * Search box + filter selects + Apply / Reset for an admin list. A plain GET form: submitting it
 * never carries `page`, so a new filter always starts on page 1. `hidden` keeps the values that
 * are not fields here (the status tab, the list name, the per-page size).
 */
export async function AdminListToolbar({
  q,
  searchLabel,
  searchPlaceholder,
  filters,
  hidden,
  resetHref,
  filtered,
  children,
}: {
  q: string | undefined;
  searchLabel?: string;
  searchPlaceholder: string;
  filters: AdminToolbarFilter[];
  hidden?: Record<string, string | undefined>;
  resetHref: string;
  /** Something is set: show Reset. */
  filtered: boolean;
  /** Extra fields (date range, ...) placed after the selects. */
  children?: ReactNode;
}): Promise<ReactNode> {
  const t = await getTranslations('admin.list');
  return (
    <form
      method="get"
      className={cn(ADMIN_PANEL, 'grid grid-cols-1 gap-4 p-5 sm:grid-cols-2 lg:grid-cols-6')}
    >
      {Object.entries(hidden ?? {}).map(([name, value]) =>
        value ? <input key={name} type="hidden" name={name} value={value} /> : null,
      )}
      <label className={cn(ADMIN_LABEL_CLASS, 'sm:col-span-2 lg:col-span-2')}>
        {searchLabel ?? t('searchLabel')}
        <span className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="search"
            name="q"
            defaultValue={q ?? ''}
            placeholder={searchPlaceholder}
            maxLength={120}
            className={cn(ADMIN_FIELD, 'pl-9', q && 'border-primary/60 bg-primary/[0.06]')}
          />
        </span>
      </label>
      {filters.map((filter) => (
        <label key={filter.name} className={ADMIN_LABEL_CLASS}>
          {filter.label}
          <select
            name={filter.name}
            defaultValue={filter.value ?? ''}
            className={cn(ADMIN_FIELD, filter.value && 'border-primary/60 bg-primary/[0.06]')}
          >
            <option value="">{t('any')}</option>
            {filter.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      ))}
      {children}
      <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-6">
        <Button type="submit" size="sm" className="h-11 px-5 text-sm">
          <SlidersHorizontal aria-hidden="true" />
          {t('apply')}
        </Button>
        {filtered ? (
          <Button asChild variant="outline" size="sm" className="h-11 px-5 text-sm">
            <Link href={resetHref}>{t('reset')}</Link>
          </Button>
        ) : null}
      </div>
    </form>
  );
}
