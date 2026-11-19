import {
  HOME_BLOCKS,
  type HomeBlock,
  type HomeBlockContent,
  type HomeListDef,
  type HomeListItem,
  listsOfBlock,
  pickLocale,
  safeHttpsUrl,
} from './catalog';

type Messages = Record<string, unknown>;
type Container = Record<string, unknown> | unknown[];

/**
 * Applies the admin's home-page overrides (`homepage_blocks`) onto one locale's messages, so every
 * `t('home.main…')` / `t.raw(…)` on the page — server and client — renders the edited copy with no
 * change in the blocks themselves. Pure and defensive: an override only lands on a path that
 * exists in the built-in dictionary with the same kind of value (a string over a string, a list
 * over a list); anything else is ignored, so a stale or malformed row can never break the page.
 */
export function applyHomeOverrides(
  messages: Messages,
  blocks: Partial<Record<string, HomeBlockContent>>,
  locale: string,
): Messages {
  const home = messages.home as Messages | undefined;
  const builtIn = home?.main as Messages | undefined;
  if (!home || !builtIn) return messages;

  const touched = HOME_BLOCKS.some((block) => {
    const content = blocks[block];
    return Boolean(content?.texts && Object.keys(content.texts).length) || Boolean(content?.lists);
  });
  if (!touched) return messages;

  const main = structuredClone(builtIn);
  for (const block of HOME_BLOCKS) {
    const content = blocks[block];
    if (!content) continue;
    for (const [path, value] of Object.entries(content.texts ?? {})) {
      const text = locale === 'es' ? value?.es : value?.en;
      if (typeof text === 'string' && text.trim() && path.startsWith(`${block}.`)) {
        setExisting(main, path, text, 'string');
      }
    }
    for (const list of listsOfBlock(block as HomeBlock)) {
      const items = content.lists?.[list.path];
      if (!Array.isArray(items)) continue;
      const rendered = items
        .map((item) => renderListItem(list, item, locale))
        .filter((item) => item !== null);
      setExisting(main, list.path, rendered, 'array');
    }
  }

  return { ...messages, home: { ...home, main } };
}

/** One stored list item as the block reads it from `t.raw(...)`, in the given locale. */
export function renderListItem(
  list: HomeListDef,
  item: HomeListItem,
  locale: string,
): string | Record<string, unknown> | null {
  if (list.kind === 'strings') {
    const text = pickLocale(item.text, locale).trim();
    return text || null;
  }
  const out: Record<string, unknown> = {};
  for (const field of list.fields ?? []) out[field] = pickLocale(item.fields?.[field], locale);
  if (list.photos && item.photo && list.photos.includes(item.photo)) out.photo = item.photo;
  // Re-checked at render: a row written outside the admin panel must not inject a link.
  if (list.video) out.videoUrl = safeHttpsUrl(item.videoUrl);
  if (list.ambassador) {
    out.regions = item.regions ?? [];
    out.countryCode = item.countryCode ?? '';
  }
  return out;
}

function setExisting(
  root: Messages,
  path: string,
  value: unknown,
  expected: 'string' | 'array',
): void {
  const segments = path.split('.');
  let node: Container = root;
  for (const segment of segments.slice(0, -1)) {
    const next: unknown = Array.isArray(node)
      ? node[Number(segment)]
      : (node as Record<string, unknown>)[segment];
    if (!next || typeof next !== 'object') return;
    node = next as Container;
  }
  const last = segments.at(-1)!;
  const current: unknown = Array.isArray(node)
    ? node[Number(last)]
    : (node as Record<string, unknown>)[last];
  const fits = expected === 'string' ? typeof current === 'string' : Array.isArray(current);
  if (!fits) return;
  if (Array.isArray(node)) node[Number(last)] = value;
  else (node as Record<string, unknown>)[last] = value;
}
