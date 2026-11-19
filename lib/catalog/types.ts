/**
 * People catalog ("Explore Mindsetis", spec §5.6, step 1 — 16.11.2026). Client-safe types shared
 * by the page, the filter UI and the "Load more" action.
 *
 * Open to everyone, guests included (owner's decision 16.11.2026): the cards are read through
 * the `catalog_people` database function, which returns only card fields. Since 19.11.2026 a
 * Member's full page (`/members/[username]`) is open to guests too (`public_member_page`), like a
 * Mindsetter's page; Members the team hid (`profiles.page_hidden`) are in neither.
 */

export const CATALOG_TABS = ['all', 'mindsetters', 'members'] as const;
export type CatalogTab = (typeof CATALOG_TABS)[number];

/** Which list a card belongs to — one tab per kind; every listed person is in exactly one. */
export type CatalogKind = 'mindsetter' | 'member';

/** Cards per "Load more" step on the Mindsetters / Members tabs. */
export const CATALOG_PAGE_SIZE = 24;
/** Cards per preview row on the All tab (Figma: 4 Mindsetters, 4 Members — one row of four, 310px each). */
export const CATALOG_PREVIEW_SIZE: Readonly<Record<CatalogKind, number>> = {
  mindsetter: 4,
  member: 4,
};

export type CatalogFilters = {
  /** Free text: name, @nickname, role, company, and a Mindsetter's topics. */
  q: string;
  /** Industry slugs (`lib/constants/industries.ts`). */
  industries: string[];
  /** Interest slugs (`lib/constants/interests.ts`). */
  interests: string[];
  /** ISO 3166-1 alpha-2 codes, upper case. */
  countries: string[];
  /** Language values (`lib/constants/languages.ts`). */
  languages: string[];
};

export const EMPTY_CATALOG_FILTERS: CatalogFilters = {
  q: '',
  industries: [],
  interests: [],
  countries: [],
  languages: [],
};

/** One card, already resolved for display (labels localized, unapproved custom industry dropped). */
export type CatalogPerson = {
  id: string;
  kind: CatalogKind;
  username: string;
  name: string;
  avatarUrl: string | null;
  /** Job role, e.g. "CEO". */
  role: string | null;
  /** First company only (the field may hold a comma-separated list). */
  company: string | null;
  /** "City, Country" (region added only when it tells something new), or null. */
  location: string | null;
  industryLabels: string[];
  /** Upper-case two-letter badges, e.g. ["EN", "UA", "ES"]. */
  languageCodes: string[];
  /** Mindsetters: the titles of "What I help with"; Members: empty. */
  topics: string[];
  isVerified: boolean;
  /** Locale-less path of the person's page (`/mindsetters/…` or `/members/…`). */
  href: string;
};

export type CatalogPage = {
  people: CatalogPerson[];
  /** All matches for this kind and these filters (for counters and "Load more"). */
  total: number;
};

export type CatalogCountryOption = { code: string; name: string; people: number };
