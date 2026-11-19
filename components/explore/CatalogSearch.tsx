'use client';

import { Search, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';

import { useRouter } from '@/i18n/navigation';
import { catalogHref, MAX_CATALOG_SEARCH } from '@/lib/catalog/params';
import type { CatalogFilters, CatalogTab } from '@/lib/catalog/types';

type CatalogSearchProps = {
  tab: CatalogTab;
  filters: CatalogFilters;
};

/**
 * "Search by nickname, role, topic…" — Figma search field of the catalog frames. Submitting
 * (Enter or the magnifier) puts the text into the URL next to the active tab and filters; the
 * × empties it and reloads without it. No suggestions yet (a later step).
 */
export function CatalogSearch({ tab, filters }: CatalogSearchProps) {
  const t = useTranslations('explore.search');
  const router = useRouter();
  const [value, setValue] = useState(filters.q);

  function go(q: string) {
    router.push(catalogHref(tab, { ...filters, q }));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    go(value.trim());
  }

  function handleClear() {
    setValue('');
    if (filters.q) go('');
  }

  return (
    <form
      role="search"
      onSubmit={handleSubmit}
      className="flex h-14 min-w-0 items-center gap-2 rounded-lg border border-input bg-card pr-2 pl-4 transition-colors focus-within:border-input-focus"
    >
      <button
        type="submit"
        aria-label={t('submit')}
        className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Search className="size-4" aria-hidden="true" />
      </button>
      <input
        type="search"
        name="q"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        maxLength={MAX_CATALOG_SEARCH}
        placeholder={t('placeholder')}
        aria-label={t('label')}
        autoComplete="off"
        className="h-full min-w-0 flex-1 appearance-none bg-transparent text-sm font-medium text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
      />
      {value ? (
        <button
          type="button"
          onClick={handleClear}
          aria-label={t('clear')}
          className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      ) : null}
    </form>
  );
}
