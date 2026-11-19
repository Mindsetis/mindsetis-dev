'use client';

import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import {
  createContext,
  type ReactNode,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';

import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import {
  Dialog,
  DialogCloseButton,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Link, useRouter } from '@/i18n/navigation';
import { activeFilterCount, catalogHref } from '@/lib/catalog/params';
import type { CatalogCountryOption, CatalogFilters, CatalogTab } from '@/lib/catalog/types';
import {
  getIndustryOptions,
  getLanguageOptions,
  interestCategoryLabel,
  interestLabel,
} from '@/lib/constants/catalog-labels';
import { INTEREST_CATEGORIES, type InterestCategory } from '@/lib/constants/interest-categories';
import { INTERESTS } from '@/lib/constants/interests';
import { cn } from '@/lib/utils';

type FilterKey = 'interests' | 'industries' | 'countries' | 'languages';
type Option = { value: string; label: string; search?: string };

type CatalogFiltersProps = {
  tab: CatalogTab;
  filters: CatalogFilters;
  countries: CatalogCountryOption[];
};

/** The panel is a right-hand column from `lg` up (Figma desktop); below that it is a sheet. */
const DESKTOP_QUERY = '(min-width: 1024px)';

function subscribeDesktop(onChange: () => void) {
  const media = window.matchMedia(DESKTOP_QUERY);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

function useIsDesktop(): boolean {
  return useSyncExternalStore(
    subscribeDesktop,
    () => window.matchMedia(DESKTOP_QUERY).matches,
    () => false,
  );
}

function toggle(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

/** A collapsible group of the panel (Figma: "Interests ⌄", "Industry ›", …). */
function FilterGroup({
  id,
  title,
  count,
  countLabel,
  defaultOpen,
  selected,
  removeLabel,
  children,
}: {
  id: string;
  title: string;
  count: number;
  countLabel: string;
  defaultOpen?: boolean;
  /** The picked values; shown as removable chips while the group is collapsed (Figma "Country"). */
  selected?: { value: string; label: string; onRemove: () => void }[];
  removeLabel?: (label: string) => string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(Boolean(defaultOpen));
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <section className="border-b border-[#2a2a2a]">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((value) => !value)}
          className="flex min-h-14 w-full cursor-pointer items-center justify-between gap-3 py-4 text-left text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex items-center gap-2">
            {title}
            {count > 0 && open ? (
              <span className="rounded-full bg-primary px-2 text-[12px] leading-5 font-bold text-primary-foreground">
                <span className="sr-only">{countLabel}</span>
                <span aria-hidden="true">{count}</span>
              </span>
            ) : null}
          </span>
          <Chevron aria-hidden="true" className="size-5 shrink-0" />
        </button>
      </h3>
      {!open && selected && selected.length > 0 ? (
        <ul className="flex flex-wrap gap-2 pb-4">
          {selected.map((item) => (
            <li key={item.value}>
              <button
                type="button"
                onClick={item.onRemove}
                aria-label={removeLabel ? removeLabel(item.label) : item.label}
                className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-full border border-border bg-card px-3 text-[14px] text-foreground outline-none hover:border-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                {item.label}
                <X className="size-3" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div id={id} hidden={!open} className="pb-4">
        {children}
      </div>
    </section>
  );
}

/** Checkbox rows with an optional search box (Industry, Country, Languages). */
function OptionList({
  options,
  selected,
  onToggle,
  searchable,
  groupLabel,
}: {
  options: Option[];
  selected: string[];
  onToggle: (value: string) => void;
  searchable?: boolean;
  groupLabel: string;
}) {
  const t = useTranslations('explore.filters');
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const visible = needle
    ? options.filter((option) =>
        `${option.label} ${option.search ?? ''}`.toLowerCase().includes(needle),
      )
    : options;

  return (
    <div className="flex flex-col gap-4">
      {searchable ? (
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-[17px] size-4 -translate-y-1/2 text-foreground"
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchPlaceholder')}
            className="h-[46px] w-full rounded-lg border border-input bg-transparent pr-4 pl-[45px] text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-input-focus"
          />
        </div>
      ) : null}
      <ul
        role="group"
        className="flex max-h-[280px] flex-col gap-4 overflow-y-auto"
        aria-label={groupLabel}
      >
        {visible.length === 0 ? (
          <li className="text-sm text-muted-foreground">{t('noOptions')}</li>
        ) : null}
        {visible.map((option) => {
          const checked = selected.includes(option.value);
          return (
            <li key={option.value}>
              <button
                type="button"
                role="checkbox"
                aria-checked={checked}
                onClick={() => onToggle(option.value)}
                className="flex min-h-[22px] w-full cursor-pointer items-center gap-3 text-left text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'flex size-[18px] shrink-0 items-center justify-center rounded border border-border',
                    checked && 'border-primary bg-primary text-primary-foreground',
                  )}
                >
                  {checked ? <Check className="size-3" /> : null}
                </span>
                <span className="min-w-0 flex-1">{option.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Interests (Figma `1863:44310`): "Choose your interests" over a row of category chips ("All" + 5),
 * then the tag chips grouped under a sub-heading per category (the chosen one, or all of them).
 * Chips are 40px high with 12px text, and the check-circle on the picked ones (the `Chip` kit).
 */
function InterestsPicker({
  selected,
  onToggle,
}: {
  selected: string[];
  onToggle: (value: string) => void;
}) {
  const t = useTranslations('explore.filters');
  const tCatalog = useTranslations('catalog');
  const [category, setCategory] = useState<InterestCategory | 'all'>('all');
  const groups = useMemo(() => {
    const seen = new Set<string>();
    const unique = INTERESTS.filter((interest) => {
      if (seen.has(interest.value)) return false;
      seen.add(interest.value);
      return true;
    }).sort((a, b) => a.sortOrder - b.sortOrder);
    const shown = category === 'all' ? INTEREST_CATEGORIES : [category];
    return shown
      .map((item) => ({ category: item, tags: unique.filter((tag) => tag.category === item) }))
      .filter((group) => group.tags.length > 0);
  }, [category]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <p className="text-[12px] font-bold tracking-[0.3em] text-muted-foreground uppercase">
          {t('chooseInterests')}
        </p>
        <div className="flex flex-wrap gap-2">
          <Chip selected={category === 'all'} onClick={() => setCategory('all')}>
            {t('allInterests')}
          </Chip>
          {INTEREST_CATEGORIES.map((item) => (
            <Chip key={item} selected={category === item} onClick={() => setCategory(item)}>
              {interestCategoryLabel(tCatalog, item)}
            </Chip>
          ))}
        </div>
      </div>
      {groups.map((group) => (
        <div key={group.category} className="flex flex-col gap-2">
          <p className="text-[12px] text-foreground">
            {interestCategoryLabel(tCatalog, group.category)}
          </p>
          <div className="flex flex-wrap gap-2">
            {group.tags.map((interest) => (
              <Chip
                key={interest.value}
                showCheck
                selected={selected.includes(interest.value)}
                onClick={() => onToggle(interest.value)}
              >
                {interest.emoji} {interestLabel(tCatalog, interest.value)}
              </Chip>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * The filter panel — bottom sheet on a phone (`MC · Filters`, `1797:40588`), persistent right-hand
 * column on desktop (`1417:19661`). The draft lives here and reaches the URL on "Show results"
 * (both designs have that button).
 */
function FilterPanel({
  variant,
  tab,
  applied,
  countries,
  onClose,
  onApplied,
}: {
  variant: 'sheet' | 'column';
  tab: CatalogTab;
  applied: CatalogFilters;
  countries: CatalogCountryOption[];
  onClose: () => void;
  onApplied?: () => void;
}) {
  const t = useTranslations('explore.filters');
  const tCatalog = useTranslations('catalog');
  const locale = useLocale();
  const router = useRouter();
  const [draft, setDraft] = useState<CatalogFilters>(applied);

  // The column stays mounted while the URL changes (tab switch, × on an applied chip), so the
  // draft follows the URL.
  const appliedKey = JSON.stringify([
    applied.interests,
    applied.industries,
    applied.countries,
    applied.languages,
  ]);
  const [seenKey, setSeenKey] = useState(appliedKey);
  if (seenKey !== appliedKey) {
    setSeenKey(appliedKey);
    setDraft(applied);
  }

  const industryOptions = useMemo(() => getIndustryOptions(tCatalog, locale), [tCatalog, locale]);
  const languageOptions = useMemo<Option[]>(
    () =>
      getLanguageOptions(locale).map((option) => ({
        value: option.value,
        label: option.label,
        search: option.englishLabel,
      })),
    [locale],
  );
  const countryOptions = useMemo<Option[]>(
    () => countries.map((country) => ({ value: country.code, label: country.name })),
    [countries],
  );

  const count = activeFilterCount(draft);
  const update = (key: FilterKey, value: string) =>
    setDraft((current) => ({ ...current, [key]: toggle(current[key], value) }));
  const picked = (key: FilterKey, options: Option[]) =>
    draft[key].map((value) => ({
      value,
      label: options.find((option) => option.value === value)?.label ?? value,
      onRemove: () => update(key, value),
    }));
  const removeLabel = (label: string) => t('remove', { label });

  function apply() {
    // The search text comes from the URL, not the draft: a search submitted while the column is
    // open must not be overwritten by a stale copy.
    router.push(catalogHref(tab, { ...draft, q: applied.q }), { scroll: false });
    onApplied?.();
  }

  function clearAll() {
    setDraft({ ...draft, industries: [], interests: [], countries: [], languages: [] });
  }

  const isSheet = variant === 'sheet';
  const clearButton =
    count > 0 ? (
      <button
        type="button"
        onClick={clearAll}
        className={cn(
          'cursor-pointer text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring',
          isSheet ? 'text-sm' : 'text-base font-bold underline',
        )}
      >
        {t('clearAllCount', { count })}
      </button>
    ) : null;

  return (
    <>
      {isSheet ? (
        <>
          <div
            aria-hidden="true"
            className="mx-auto mt-3 h-1 w-10 shrink-0 rounded-full bg-white/30"
          />
          <div className="flex items-center justify-between gap-3 px-4 pt-3 pb-4">
            <DialogTitle className="text-m">{t('title')}</DialogTitle>
            <div className="flex items-center gap-4">
              {clearButton}
              <DialogCloseButton
                label={t('close')}
                className="border border-white/40 bg-black text-foreground hover:bg-black"
              />
            </div>
          </div>
          <DialogDescription className="sr-only">{t('description')}</DialogDescription>
        </>
      ) : (
        <div className="flex items-center justify-between gap-3 pb-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              aria-label={t('close')}
              className="flex size-8 cursor-pointer items-center justify-center rounded-full text-foreground outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronLeft aria-hidden="true" className="size-5" />
            </button>
            <SlidersHorizontal aria-hidden="true" className="size-4 text-primary" />
            <h2 id="explore-filters-title" className="font-display text-m">
              {t('title')}
            </h2>
          </div>
          {clearButton}
          <p id="explore-filters-description" className="sr-only">
            {t('description')}
          </p>
        </div>
      )}

      <div className={cn(isSheet && 'flex-1 overflow-y-auto px-4')}>
        <FilterGroup
          id={`explore-filter-interests-${variant}`}
          title={t('groups.interests')}
          count={draft.interests.length}
          countLabel={t('selectedCount', { count: draft.interests.length })}
          defaultOpen={isSheet}
        >
          <InterestsPicker selected={draft.interests} onToggle={(v) => update('interests', v)} />
        </FilterGroup>
        <FilterGroup
          id={`explore-filter-industry-${variant}`}
          title={t('groups.industry')}
          count={draft.industries.length}
          countLabel={t('selectedCount', { count: draft.industries.length })}
          selected={picked('industries', industryOptions)}
          removeLabel={removeLabel}
        >
          <OptionList
            searchable
            groupLabel={t('groups.industry')}
            options={industryOptions}
            selected={draft.industries}
            onToggle={(v) => update('industries', v)}
          />
        </FilterGroup>
        <FilterGroup
          id={`explore-filter-country-${variant}`}
          title={t('groups.country')}
          count={draft.countries.length}
          countLabel={t('selectedCount', { count: draft.countries.length })}
          selected={picked('countries', countryOptions)}
          removeLabel={removeLabel}
        >
          <OptionList
            groupLabel={t('groups.country')}
            options={countryOptions}
            selected={draft.countries}
            onToggle={(v) => update('countries', v)}
          />
        </FilterGroup>
        <FilterGroup
          id={`explore-filter-languages-${variant}`}
          title={t('groups.languages')}
          count={draft.languages.length}
          countLabel={t('selectedCount', { count: draft.languages.length })}
          selected={picked('languages', languageOptions)}
          removeLabel={removeLabel}
        >
          <OptionList
            searchable
            groupLabel={t('groups.languages')}
            options={languageOptions}
            selected={draft.languages}
            onToggle={(v) => update('languages', v)}
          />
        </FilterGroup>
      </div>

      {/* Column: right under the last group (owner, 19.11.2026), and pinned to the bottom of the
          column's own scroll area only when the open groups are taller than the screen. */}
      <div
        className={cn(
          isSheet
            ? 'border-t border-[#2a2a2a] px-4 py-4'
            : 'sticky bottom-0 z-10 bg-card pt-6 pb-10',
        )}
      >
        <Button
          type="button"
          size="lg"
          // The Figma sheet keeps the light-blue→cyan gradient on a phone too; the shared primary
          // button is flat below `md`, so its gradient variables are set here for every width.
          className="h-[52px] w-full bg-transparent shadow-glow-primary [--btn-fill-active:var(--gradient-primary-active)] [--btn-fill-normal:var(--gradient-primary)]"
          onClick={apply}
        >
          {t('showResults')}
        </Button>
      </div>
    </>
  );
}

type FiltersContextValue = { open: boolean; setOpen: (open: boolean) => void; isDesktop: boolean };
const FiltersContext = createContext<FiltersContextValue | null>(null);

/**
 * Page frame of the catalog. Holds whether the filters are open and draws them: a persistent
 * column on the right on desktop (no dimming; the card grid narrows to three columns — Figma
 * `1417:19363`), a bottom sheet below `lg`. The open state is client state, not part of the URL.
 */
export function CatalogFiltersLayout({
  tab,
  filters,
  countries,
  children,
}: CatalogFiltersProps & { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const isDesktop = useIsDesktop();
  const close = () => setOpen(false);
  const columnOpen = open && isDesktop;

  return (
    <FiltersContext.Provider value={{ open, setOpen, isDesktop }}>
      <Dialog open={open && !isDesktop} onOpenChange={setOpen}>
        <div
          data-filters={columnOpen ? 'open' : 'closed'}
          className="group/catalog mx-auto flex w-full max-w-[1440px]"
        >
          <div className="flex min-w-0 flex-1 flex-col gap-8 px-4 pt-8 pb-16 sm:px-6 md:gap-10 md:pb-24 lg:px-[70px] lg:group-data-[filters=open]/catalog:pr-5">
            {children}
          </div>
          {columnOpen ? (
            // The column's background runs on to the right edge of the window on screens wider
            // than the 1440 frame (a 100vmax shadow, clipped to the right side only, so it adds no
            // scroll width). The panel itself sticks under the 88px header while the cards scroll.
            <aside
              aria-labelledby="explore-filters-title"
              aria-describedby="explore-filters-description"
              className="w-[378px] shrink-0 bg-card shadow-[0_0_0_100vmax_var(--color-card)] [clip-path:inset(0_-100vmax_0_0)]"
            >
              <div className="sticky top-[88px] flex max-h-[calc(100dvh-88px)] flex-col overflow-y-auto overscroll-contain px-7 pt-8">
                <FilterPanel
                  variant="column"
                  tab={tab}
                  applied={filters}
                  countries={countries}
                  onClose={close}
                />
              </div>
            </aside>
          ) : null}
        </div>
        <DialogContent
          showCloseButton={false}
          className={cn(
            'top-auto bottom-0 left-0 flex h-[calc(100dvh-60px)] max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-t-[20px] rounded-b-none border-0 bg-card p-0',
            'data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom',
          )}
        >
          {/* Mounted only while open, so every opening starts from the applied filters. */}
          <FilterPanel
            variant="sheet"
            tab={tab}
            applied={filters}
            countries={countries}
            onClose={close}
            onApplied={close}
          />
        </DialogContent>
      </Dialog>
    </FiltersContext.Provider>
  );
}

/** The "Filters" button: toggles the column on desktop, opens the sheet on a phone. */
export function CatalogFiltersControl({ filters }: { filters: CatalogFilters }) {
  const t = useTranslations('explore.filters');
  const context = useContext(FiltersContext);
  const count = activeFilterCount(filters);
  if (!context) return null;
  const { open, setOpen, isDesktop } = context;

  return (
    <DialogTrigger asChild>
      <Button
        type="button"
        variant="outline"
        size="lg"
        className="w-full md:w-auto"
        aria-expanded={isDesktop ? open : undefined}
        onClick={(event) => {
          // On desktop the dialog is never open, so Radix would only ever "open" it; here the
          // button toggles the column instead.
          if (isDesktop) {
            event.preventDefault();
            setOpen(!open);
          }
        }}
      >
        <SlidersHorizontal aria-hidden="true" />
        {t('button')}
        {count > 0 ? (
          <span className="rounded-full bg-primary px-2 text-[12px] leading-5 text-primary-foreground">
            <span className="sr-only">{t('selectedCount', { count })}</span>
            <span aria-hidden="true">{count}</span>
          </span>
        ) : null}
      </Button>
    </DialogTrigger>
  );
}

/** The applied filters as removable chips + "Clear all" (shown under the search row). */
export function AppliedFilterChips({ tab, filters, countries }: CatalogFiltersProps) {
  const t = useTranslations('explore.filters');
  const tCatalog = useTranslations('catalog');
  const locale = useLocale();

  const chips = useMemo(() => {
    const languageLabels = new Map(getLanguageOptions(locale).map((o) => [o.value, o.label]));
    const countryNames = new Map(countries.map((c) => [c.code, c.name]));
    const industryLabels = new Map(
      getIndustryOptions(tCatalog, locale).map((o) => [o.value, o.label]),
    );
    const groups: { key: FilterKey; label: (value: string) => string }[] = [
      { key: 'interests', label: (v) => interestLabel(tCatalog, v) },
      { key: 'industries', label: (v) => industryLabels.get(v) ?? v },
      { key: 'countries', label: (v) => countryNames.get(v) ?? v },
      { key: 'languages', label: (v) => languageLabels.get(v) ?? v },
    ];
    return groups.flatMap(({ key, label }) =>
      filters[key].map((value) => ({
        id: `${key}:${value}`,
        label: label(value),
        href: catalogHref(tab, {
          ...filters,
          [key]: filters[key].filter((item) => item !== value),
        }),
      })),
    );
  }, [countries, filters, locale, tCatalog, tab]);

  if (chips.length === 0) return null;
  const chipClass =
    'inline-flex h-8 items-center gap-2 rounded-full border border-border bg-card px-3 text-[12px] text-foreground transition-colors hover:border-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

  return (
    <ul aria-label={t('applied')} className="flex flex-wrap gap-2">
      {chips.map((chip) => (
        <li key={chip.id}>
          <Link
            href={chip.href}
            aria-label={t('remove', { label: chip.label })}
            className={chipClass}
          >
            {chip.label}
            <X className="size-3" aria-hidden="true" />
          </Link>
        </li>
      ))}
      <li>
        <Link href={catalogHref(tab, { q: filters.q })} className={chipClass}>
          {t('clearAll')}
          <X className="size-3" aria-hidden="true" />
        </Link>
      </li>
    </ul>
  );
}
