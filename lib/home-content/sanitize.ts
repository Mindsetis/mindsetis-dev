import {
  type Bilingual,
  HOME_BLOCKS,
  type HomeBlock,
  type HomeBlockContent,
  type HomeListItem,
  listsOfBlock,
  type SiteLinks,
  SOCIAL_LINK_KEYS,
  TOP_MINDSETTERS_CARDS,
} from './catalog';

/**
 * Re-shapes `homepage_blocks` rows into exactly the types the site expects, dropping anything
 * else (security review 14.11). The admin's save action already validates what it writes, but a
 * row can also be written outside it (an admin calling the database API directly); with this, a
 * malformed row degrades to "that piece is ignored" instead of a crash on every page.
 */

type Raw = Record<string, unknown>;
const isObject = (value: unknown): value is Raw =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function bilingual(value: unknown): Bilingual | null {
  if (!isObject(value)) return null;
  const out: Bilingual = {};
  const en = str(value.en);
  const es = str(value.es);
  if (en !== undefined) out.en = en;
  if (es !== undefined) out.es = es;
  return out;
}

function listItem(value: unknown): HomeListItem | null {
  if (!isObject(value)) return null;
  const item: HomeListItem = {};
  if (isObject(value.fields)) {
    const fields: Record<string, Bilingual> = {};
    for (const [key, field] of Object.entries(value.fields)) {
      const clean = bilingual(field);
      if (clean) fields[key] = clean;
    }
    item.fields = fields;
  }
  const text = bilingual(value.text);
  if (text) item.text = text;
  if (str(value.photo)) item.photo = str(value.photo);
  if (value.videoUrl === null || typeof value.videoUrl === 'string') item.videoUrl = value.videoUrl;
  if (Array.isArray(value.regions))
    item.regions = value.regions.filter((r) => typeof r === 'string');
  if (str(value.countryCode)) item.countryCode = str(value.countryCode);
  return item;
}

function blockContent(block: HomeBlock, value: unknown): HomeBlockContent {
  if (!isObject(value)) return {};
  const content: HomeBlockContent = {};
  if (isObject(value.texts)) {
    const texts: Record<string, Bilingual> = {};
    for (const [path, text] of Object.entries(value.texts)) {
      const clean = bilingual(text);
      if (clean && path.startsWith(`${block}.`)) texts[path] = clean;
    }
    content.texts = texts;
  }
  if (isObject(value.lists)) {
    const lists: Record<string, HomeListItem[]> = {};
    for (const list of listsOfBlock(block)) {
      const items = value.lists[list.path];
      if (Array.isArray(items)) {
        lists[list.path] = items.map(listItem).filter((item): item is HomeListItem => !!item);
      }
    }
    content.lists = lists;
  }
  if (typeof value.videoUrl === 'string') content.videoUrl = value.videoUrl;
  if (Array.isArray(value.mindsetterIds)) {
    content.mindsetterIds = value.mindsetterIds.filter(
      (id): id is string => typeof id === 'string' && UUID.test(id),
    );
  }
  if (Array.isArray(value.cardLinks)) {
    content.cardLinks = value.cardLinks
      .slice(0, TOP_MINDSETTERS_CARDS)
      .map((link) => (typeof link === 'string' ? link : ''));
  }
  return content;
}

export function sanitizeHomeBlocks(
  rows: Record<string, unknown>,
): Partial<Record<string, HomeBlockContent>> & { links?: SiteLinks } {
  const out: Partial<Record<string, HomeBlockContent>> & { links?: SiteLinks } = {};
  for (const block of HOME_BLOCKS) {
    if (rows[block] !== undefined) out[block] = blockContent(block, rows[block]);
  }
  if (isObject(rows.links)) {
    const links: SiteLinks = {};
    for (const key of SOCIAL_LINK_KEYS) {
      const value = str(rows.links[key]);
      if (value) links[key] = value;
    }
    out.links = links;
  }
  return out;
}
