/**
 * What the admin can edit on the home page (admin panel, 14.11.2026) — shared by the site (to
 * render overrides), the editor (to build its form) and the save action (to validate).
 * Client-safe: no server imports, no message files.
 *
 * TEXTS are every string under `home.main.<block>` in the dictionaries, EXCEPT the lists below
 * and the structural `id`s — the editor generates one field per string, the site swaps the
 * override in at request time (`merge.ts`), so the blocks themselves need no changes for text.
 *
 * LISTS can grow, shrink and be reordered. Each item carries BOTH languages, so the order, the
 * photo and the link of a card are the same in EN and ES; an empty Spanish field falls back to
 * the English one.
 */

import { ORIGINALS_REALITY_SHOW_URL } from '@/lib/config/brand-links';

export const HOME_BLOCKS = [
  'hero',
  'whatIsMindsetis',
  'threeWays',
  'aiSearch',
  'topMindsetters',
  'events',
  'originals',
  'ambassadors',
  'faq',
] as const;
export type HomeBlock = (typeof HOME_BLOCKS)[number];

export const HOME_LOCALES = ['en', 'es'] as const;
export type HomeLocale = (typeof HOME_LOCALES)[number];

// --- Photos the site already has (the admin picks among these; uploading is not in scope) -----

export const EVENT_PHOTOS = [
  '/images/main-page/event-mastermind.jpg',
  '/images/main-page/event-anakondra-tank.jpg',
  '/images/main-page/event-brain-lab.jpg',
  '/images/main-page/event-chew-chat.jpg',
  '/images/main-page/event-sensession.jpg',
] as const;

export const ORIGINALS_PHOTOS = [
  '/images/main-page/originals-reality-show.jpg',
  '/images/main-page/originals-interview.jpg',
  '/images/main-page/originals-breakdown.jpg',
] as const;

/** Video of each built-in Originals card, by position (only the reality show has one so far). */
export const ORIGINALS_DEFAULT_VIDEO_URLS: readonly (string | null)[] = [
  ORIGINALS_REALITY_SHOW_URL,
  null,
  null,
];

export const AMBASSADOR_PHOTOS = [
  '/images/main-page/ambassador-1.jpg',
  '/images/main-page/ambassador-2.jpg',
  '/images/main-page/ambassador-3.jpg',
  '/images/main-page/ambassador-4.jpg',
  '/images/main-page/mindsetter-1.jpg',
  '/images/main-page/mindsetter-2.jpg',
  '/images/main-page/mindsetter-3.jpg',
  '/images/main-page/mindsetter-4.jpg',
] as const;

/** Countries an ambassador card can show — exactly the flags in `public/images/flags/`. */
export const AMBASSADOR_COUNTRIES = ['br', 'ca', 'co', 'de', 'in', 'pt', 'sg', 'us'] as const;

/** Region tabs of the Ambassadors block (`home.main.ambassadors.tabs`, minus "All"). */
export const AMBASSADOR_REGIONS = ['usa', 'europe', 'latam', 'northAmerica', 'asia'] as const;

// --- Lists ------------------------------------------------------------------------------------

export type HomeListDef = {
  path: string;
  block: HomeBlock;
  /** `strings` = a list of short texts (chips); `items` = cards with named text fields. */
  kind: 'strings' | 'items';
  fields?: readonly string[];
  /** Fields that need a multi-line input. */
  longFields?: readonly string[];
  photos?: readonly string[];
  /** Cards carry their own video link (Originals). */
  video?: boolean;
  /** Ambassador cards: region tabs + country flag. */
  ambassador?: boolean;
  max: number;
};

export const HOME_LISTS: readonly HomeListDef[] = [
  { path: 'aiSearch.popularSearches', block: 'aiSearch', kind: 'strings', max: 12 },
  {
    path: 'events.cards',
    block: 'events',
    kind: 'items',
    fields: ['name', 'description'],
    longFields: ['description'],
    photos: EVENT_PHOTOS,
    max: 20,
  },
  {
    path: 'originals.cards',
    block: 'originals',
    kind: 'items',
    fields: ['eyebrow', 'title', 'description'],
    longFields: ['title', 'description'],
    photos: ORIGINALS_PHOTOS,
    video: true,
    max: 20,
  },
  { path: 'originals.topics', block: 'originals', kind: 'strings', max: 8 },
  {
    path: 'ambassadors.cards',
    block: 'ambassadors',
    kind: 'items',
    fields: ['name', 'title', 'location', 'languages'],
    photos: AMBASSADOR_PHOTOS,
    ambassador: true,
    max: 40,
  },
  {
    path: 'faq.items',
    block: 'faq',
    kind: 'items',
    fields: ['question', 'answer'],
    longFields: ['answer'],
    max: 30,
  },
];

export const HOME_LIST_PATHS = new Set(HOME_LISTS.map((list) => list.path));

export function listsOfBlock(block: HomeBlock): readonly HomeListDef[] {
  return HOME_LISTS.filter((list) => list.block === block);
}

// --- Stored shapes ----------------------------------------------------------------------------

/** One text in both languages; a missing / blank language means "use the built-in copy". */
export type Bilingual = { en?: string; es?: string };

export type HomeListItem = {
  /** `items` lists: the card's texts. */
  fields?: Record<string, Bilingual>;
  /** `strings` lists: the chip's text. */
  text?: Bilingual;
  photo?: string;
  videoUrl?: string | null;
  regions?: string[];
  countryCode?: string;
};

export type HomeBlockContent = {
  texts?: Record<string, Bilingual>;
  lists?: Record<string, HomeListItem[]>;
  /** whatIsMindsetis: a YouTube/Vimeo link that replaces the built-in video. */
  videoUrl?: string | null;
  /** topMindsetters: profiles shown instead of the illustrative cards, in this order. */
  mindsetterIds?: string[];
  /**
   * topMindsetters: where each BUILT-IN card leads (owner, 19.11.2026), by position — 0 is the
   * founder, 1–5 the illustrative people. '' = the default (founder → her page, others → the
   * Mindsetters catalog). Checked again at render (`safeCardLink`).
   */
  cardLinks?: string[];
};

/** Built-in Top Mindsetters cards: the founder + five illustrative people. */
export const TOP_MINDSETTERS_CARDS = 6;

/**
 * A card link as the site renders it, or `null`: a page of this site (`/mindsetters/anna`,
 * `/explore?tab=mindsetters`; a leading `/en` or `/es` is dropped — the visitor's own language is
 * added back) or an absolute https URL (opens in a new tab). Anything else — `javascript:`,
 * `//host`, backslashes, credentials — is refused, at save time and again at render.
 */
export function safeCardLink(value: unknown): { href: string; external: boolean } | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw || raw.length > 300) return null;
  if (raw.startsWith('/')) {
    if (!/^\/[\w\-./~?=&%#+]*$/.test(raw)) return null;
    // Checked AFTER the language prefix is dropped: `/en//evil.com` would otherwise become the
    // protocol-relative `//evil.com` (security review 19.11.2026).
    let href = raw.replace(/^\/(?:en|es)(?=[/?#]|$)/, '');
    // `/es?tab=x` → `/?tab=x`, `/en` → `/`.
    if (!href.startsWith('/')) href = `/${href}`;
    if (href.startsWith('//')) return null;
    return { href, external: false };
  }
  const https = safeHttpsUrl(raw);
  return https ? { href: https, external: true } : null;
}

export const SOCIAL_LINK_KEYS = ['linkedin', 'instagram', 'threads', 'youtube'] as const;
export type SiteLinks = Partial<Record<(typeof SOCIAL_LINK_KEYS)[number], string>>;

/** Each footer icon may only point at its own network (security review 14.11). */
const SOCIAL_LINK_HOSTS: Record<(typeof SOCIAL_LINK_KEYS)[number], readonly string[]> = {
  linkedin: ['linkedin.com'],
  instagram: ['instagram.com'],
  threads: ['threads.net', 'threads.com'],
  youtube: ['youtube.com', 'youtu.be'],
};

/**
 * `value` as an absolute https URL without embedded credentials, or `null`. Used both when an
 * admin saves a link and again when the site renders it — a row written outside the admin
 * panel must not be able to put a `javascript:` / `data:` link on the page.
 */
export function safeHttpsUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

/** A footer social link that is https AND on that network's own domain, else `null`. */
export function safeSocialLink(key: (typeof SOCIAL_LINK_KEYS)[number], value: unknown) {
  const href = safeHttpsUrl(value);
  if (!href) return null;
  const host = new URL(href).hostname.toLowerCase();
  return SOCIAL_LINK_HOSTS[key].some((domain) => host === domain || host.endsWith(`.${domain}`))
    ? href
    : null;
}

/** The text of one language, falling back to English, then to ''. */
export function pickLocale(value: Bilingual | undefined, locale: string): string {
  const own = locale === 'es' ? value?.es : value?.en;
  if (own?.trim()) return own;
  return value?.en?.trim() ? value.en : '';
}

/** `rest` of a path whose first segment is the block (`hero.title` → `title`). */
export function pathInBlock(path: string): string {
  return path.slice(path.indexOf('.') + 1);
}
