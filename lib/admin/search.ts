/**
 * Search and URL helpers shared by the admin lists. Plain functions (no server-only imports), so
 * both the readers in `queries.ts` and the pager/toolbar components use the same rules.
 */

/** Words of a search box that a list matches (at most 5; every word must match somewhere). */
const MAX_SEARCH_WORDS = 5;

/**
 * One search word -> a safe `ilike` pattern for PostgREST `.or()` / `.ilike()`:
 * - characters that would break the `.or()` filter syntax (`,` `(` `)` quotes) and the `*`
 *   alias of `%` are dropped;
 * - LIKE wildcards typed by the admin (`%`, `_`, `\`) are escaped so they match literally.
 */
export function likePattern(word: string): string {
  const cleaned = word.replace(/[,()"'`*]/g, '').replace(/\p{Cc}/gu, '');
  return `%${cleaned.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

/** The ilike patterns for a search string, one per word (empty list = no search). */
export function searchPatterns(q: string | undefined): string[] {
  return (q ?? '')
    .split(/\s+/)
    .map((word) => word.replace(/[,()"'`*]/g, ''))
    .filter(Boolean)
    .slice(0, MAX_SEARCH_WORDS)
    .map(likePattern);
}

/** The whole search string as one pattern (for a single column such as an email). */
export function wholePattern(q: string | undefined): string | null {
  const trimmed = (q ?? '').trim();
  return trimmed.replace(/[,()"'`*]/g, '') ? likePattern(trimmed) : null;
}

/**
 * AND of ORs as PostgREST `.or()` filter strings: every word of `q` must appear in at least one
 * of `columns`. Apply with `for (const f of searchFilters(...)) query = query.or(f)` — repeated
 * `.or()` calls are ANDed.
 */
export function searchFilters(columns: string[], q: string | undefined): string[] {
  return searchPatterns(q).map((pattern) =>
    columns.map((column) => `${column}.ilike.${pattern}`).join(','),
  );
}

/** `.range()` bounds for a 1-based page. */
export function pageRange(page: number, perPage: number): [number, number] {
  return [(page - 1) * perPage, page * perPage - 1];
}

export type PagedResult<T> = {
  rows: T[];
  total: number;
  page: number;
  perPage: number;
  pageCount: number;
};

export function pagedResult<T>(
  rows: T[],
  total: number,
  page: number,
  perPage: number,
): PagedResult<T> {
  return { rows, total, page, perPage, pageCount: Math.max(1, Math.ceil(total / perPage)) };
}

/**
 * Query string of an admin list: the non-empty `params` (`page` and `perPage` handled by the
 * caller). `undefined` / empty values are skipped, so a cleared filter leaves the URL.
 */
export function adminQueryString(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  return search.toString();
}

/** `/admin/users` + `?a=b` (or just the path when nothing is set). */
export function adminHref(
  path: string,
  params: Record<string, string | number | undefined>,
): string {
  const query = adminQueryString(params);
  return query ? `${path}?${query}` : path;
}

/** First value of each query-string key (Next gives arrays for repeated keys). */
export function firstParams(
  raw: Record<string, string | string[] | undefined>,
): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(raw).map(([key, value]) => [key, Array.isArray(value) ? value[0] : value]),
  );
}
