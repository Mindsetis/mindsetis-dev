import { z } from 'zod';

import { INDUSTRY_VALUES } from '@/lib/constants/industries';
import { INTEREST_VALUES } from '@/lib/constants/interests';
import { LANGUAGE_VALUES } from '@/lib/constants/languages';

import {
  CATALOG_TABS,
  type CatalogFilters,
  type CatalogKind,
  type CatalogTab,
  EMPTY_CATALOG_FILTERS,
} from './types';

/**
 * The catalog's URL state (`/explore?tab=members&q=anna&industry=finance,technology`) — parsed
 * leniently (an unknown slug is dropped, not an error) so a stale or hand-edited link still
 * opens the catalog. Client-safe: the filter UI builds its links with `catalogHref`.
 */

export const MAX_CATALOG_SEARCH = 100;
const MAX_VALUES = 50;

const INDUSTRY_SET = new Set<string>(INDUSTRY_VALUES);
const INTEREST_SET = new Set<string>(INTEREST_VALUES);
const LANGUAGE_SET = new Set<string>(LANGUAGE_VALUES);
const COUNTRY = /^[A-Z]{2}$/;

/** Search-param keys, shared by the parser and `catalogHref`. */
const KEYS = {
  tab: 'tab',
  q: 'q',
  industries: 'industry',
  interests: 'interest',
  countries: 'country',
  languages: 'lang',
} as const;

type RawParams = Record<string, string | string[] | undefined> | URLSearchParams;

function read(params: RawParams, key: string): string {
  const value = params instanceof URLSearchParams ? params.get(key) : params[key];
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

function list(raw: string, keep: (value: string) => boolean, normalize = (v: string) => v) {
  const values = raw
    .split(',')
    .map((value) => normalize(value.trim()))
    .filter((value) => value && keep(value));
  return [...new Set(values)].slice(0, MAX_VALUES);
}

export function parseCatalogParams(params: RawParams): {
  tab: CatalogTab;
  filters: CatalogFilters;
} {
  const tabValue = read(params, KEYS.tab);
  const tab = (CATALOG_TABS as readonly string[]).includes(tabValue)
    ? (tabValue as CatalogTab)
    : 'all';
  return {
    tab,
    filters: {
      q: read(params, KEYS.q).trim().slice(0, MAX_CATALOG_SEARCH),
      industries: list(read(params, KEYS.industries), (v) => INDUSTRY_SET.has(v)),
      interests: list(read(params, KEYS.interests), (v) => INTEREST_SET.has(v)),
      countries: list(
        read(params, KEYS.countries),
        (v) => COUNTRY.test(v),
        (v) => v.toUpperCase(),
      ),
      languages: list(read(params, KEYS.languages), (v) => LANGUAGE_SET.has(v)),
    },
  };
}

/** `/explore?…` for a tab + filters (empty values are left out; the All tab has no `tab=`). */
export function catalogHref(tab: CatalogTab, filters: Partial<CatalogFilters> = {}): string {
  const merged = { ...EMPTY_CATALOG_FILTERS, ...filters };
  const search = new URLSearchParams();
  if (tab !== 'all') search.set(KEYS.tab, tab);
  if (merged.q.trim()) search.set(KEYS.q, merged.q.trim());
  for (const key of ['industries', 'interests', 'countries', 'languages'] as const) {
    if (merged[key].length) search.set(KEYS[key], merged[key].join(','));
  }
  const query = search.toString();
  return query ? `/explore?${query}` : '/explore';
}

/** Number of active filters (not counting the search text) — for the "Filters (3)" badge. */
export function activeFilterCount(filters: CatalogFilters): number {
  return (
    filters.industries.length +
    filters.interests.length +
    filters.countries.length +
    filters.languages.length
  );
}

export function tabKind(tab: Exclude<CatalogTab, 'all'>): CatalogKind {
  return tab === 'mindsetters' ? 'mindsetter' : 'member';
}

/** Zod boundary for the "Load more" Server Action (same leniency rules as the URL parser). */
export const catalogFiltersSchema = z.object({
  q: z
    .string()
    .max(MAX_CATALOG_SEARCH * 2)
    .default(''),
  industries: z.array(z.string().max(60)).max(MAX_VALUES).default([]),
  interests: z.array(z.string().max(60)).max(MAX_VALUES).default([]),
  countries: z.array(z.string().length(2)).max(MAX_VALUES).default([]),
  languages: z.array(z.string().max(60)).max(MAX_VALUES).default([]),
});

/** Re-applies the URL parser's allow-lists to an already-shaped filter object. */
export function cleanCatalogFilters(input: z.infer<typeof catalogFiltersSchema>): CatalogFilters {
  return parseCatalogParams({
    [KEYS.q]: input.q,
    [KEYS.industries]: input.industries.join(','),
    [KEYS.interests]: input.interests.join(','),
    [KEYS.countries]: input.countries.join(','),
    [KEYS.languages]: input.languages.join(','),
  }).filters;
}
