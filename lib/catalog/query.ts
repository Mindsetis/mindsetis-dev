import 'server-only';

import { getTranslations } from 'next-intl/server';

import { resolveLanguageText, resolveLocationText } from '@/components/profile/MemberProfileView';
import { resolveIndustryLabels } from '@/lib/profile/industry-labels';
import { createClient } from '@/lib/supabase/server';

import type {
  CatalogCountryOption,
  CatalogFilters,
  CatalogKind,
  CatalogPage,
  CatalogPerson,
} from './types';

/**
 * Server-side reads for the people catalog. Everything goes through the `catalog_people` /
 * `catalog_countries` database functions (migration `20261116100000_catalog_people.sql`), which
 * decide who is listed (not blocked, confirmed email, has a name and a photo; Mindsetters only
 * when their page is published) and return card fields only — this module just turns rows into
 * display-ready cards. Works the same for guests and signed-in viewers.
 */

type CatalogRow = {
  id: string;
  username: string;
  full_name: string | null;
  last_name: string | null;
  avatar_url: string | null;
  role: string | null;
  company: string | null;
  city: string | null;
  region_name: string | null;
  country: string | null;
  country_code: string | null;
  industries: string[] | null;
  industry_custom: string | null;
  languages: string[] | null;
  topics: string[] | null;
  is_verified: boolean | null;
  total_count: number | string | null;
};

function toPerson(
  row: CatalogRow,
  kind: CatalogKind,
  tCatalog: (key: string) => string,
): CatalogPerson {
  const name =
    [row.full_name, row.last_name].filter(Boolean).join(' ').trim() || `@${row.username}`;
  return {
    id: row.id,
    kind,
    username: row.username,
    name,
    avatarUrl: ownStorageAvatar(row.avatar_url),
    role: row.role?.trim() || null,
    company: row.company?.split(',')[0]?.trim() || null,
    location: resolveLocationText({
      city: row.city,
      country: row.country,
      regionName: row.region_name,
    }),
    industryLabels: resolveIndustryLabels(
      {
        industries: row.industries,
        industryCustom: row.industry_custom,
        // The function only returns `industry_custom` once staff approved it.
        industryCustomStatus: row.industry_custom ? 'approved' : null,
      },
      tCatalog,
    ),
    languageCodes: resolveLanguageText({ languages: row.languages })?.split(' / ') ?? [],
    topics: (row.topics ?? []).filter((topic) => topic.trim().length > 0),
    isVerified: row.is_verified === true,
    // Encoded: the database does not constrain the nickname format, so a value written around
    // the app's validation must not be able to change the path.
    href: `/${kind === 'mindsetter' ? 'mindsetters' : 'members'}/${encodeURIComponent(row.username)}`,
  };
}

/**
 * Photos are only shown from this project's own Storage (where every upload goes). Anything else
 * in `avatar_url` — e.g. a link written straight through the API — is dropped in favour of the
 * initial placeholder, so a guest's browser never loads a third-party image from the catalog
 * (security review 16.11.2026).
 */
const STORAGE_PREFIX = `${process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''}/storage/v1/object/public/`;
function ownStorageAvatar(url: string | null): string | null {
  return url && process.env.NEXT_PUBLIC_SUPABASE_URL && url.startsWith(STORAGE_PREFIX) ? url : null;
}

const arg = (values: string[]) => (values.length ? values : null);

/**
 * One page of a tab. On a database error the tab shows as empty rather than failing the page.
 * `pinnedFirst` (the All tab, 09.12.2026): people the team pinned in /admin/catalog-order come
 * first in that order, then the usual sort.
 */
export async function loadCatalogPeople(
  kind: CatalogKind,
  filters: CatalogFilters,
  {
    limit,
    offset = 0,
    pinnedFirst = false,
  }: { limit: number; offset?: number; pinnedFirst?: boolean },
): Promise<CatalogPage> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('catalog_people', {
    p_kind: kind,
    p_search: filters.q || undefined,
    p_industries: arg(filters.industries) ?? undefined,
    p_interests: arg(filters.interests) ?? undefined,
    p_countries: arg(filters.countries) ?? undefined,
    p_languages: arg(filters.languages) ?? undefined,
    p_limit: limit,
    p_offset: offset,
    p_pinned_first: pinnedFirst,
  });
  if (error) {
    console.error('[catalog] people read failed:', error.message);
    return { people: [], total: 0 };
  }
  const rows = (data ?? []) as CatalogRow[];
  const tCatalog = await getTranslations('catalog');
  return {
    people: rows.map((row) => toPerson(row, kind, tCatalog)),
    total: rows.length ? Number(rows[0]!.total_count ?? rows.length) : 0,
  };
}

/** Countries that have at least one person in this tab — the Country filter's options. */
export async function loadCatalogCountries(kind: CatalogKind): Promise<CatalogCountryOption[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('catalog_countries', { p_kind: kind });
  if (error) {
    console.error('[catalog] countries read failed:', error.message);
    return [];
  }
  return ((data ?? []) as { country_code: string; country: string; people: number | string }[])
    .filter((row) => row.country_code && row.country)
    .map((row) => ({
      code: row.country_code.toUpperCase(),
      name: row.country,
      people: Number(row.people),
    }));
}
