import 'server-only';

import en from '@/messages/en.json';
import es from '@/messages/es.json';

import {
  AMBASSADOR_PHOTOS,
  type Bilingual,
  HOME_LIST_PATHS,
  type HomeBlock,
  type HomeListDef,
  type HomeListItem,
  ORIGINALS_DEFAULT_VIDEO_URLS,
} from './catalog';

/**
 * The home page's BUILT-IN copy, read straight from the dictionaries (never the overridden
 * messages) — what the admin editor shows as the default of every field, and what the save action
 * compares against so an edit that equals the built-in text is not stored at all.
 */

type Tree = Record<string, unknown>;

const BUILT_IN: Record<'en' | 'es', Tree> = {
  en: (en as Tree & { home: { main: Tree } }).home.main,
  es: (es as Tree & { home: { main: Tree } }).home.main,
};

export type TextField = {
  /** Path under `home.main`, starting with the block (`hero.title`). */
  path: string;
  en: string;
  es: string;
  /** Wider input for long texts. */
  long: boolean;
};

function valueAt(tree: Tree, path: string): unknown {
  let node: unknown = tree;
  for (const segment of path.split('.')) {
    if (!node || typeof node !== 'object') return undefined;
    node = Array.isArray(node) ? node[Number(segment)] : (node as Tree)[segment];
  }
  return node;
}

/** Every editable string of a block, in dictionary order. Lists and structural `id`s excluded. */
export function textFieldsOfBlock(block: HomeBlock): TextField[] {
  const fields: TextField[] = [];
  const walk = (node: unknown, path: string) => {
    if (HOME_LIST_PATHS.has(path)) return;
    if (typeof node === 'string') {
      if (path.endsWith('.id')) return;
      const esValue = valueAt(BUILT_IN.es, path);
      fields.push({
        path,
        en: node,
        es: typeof esValue === 'string' ? esValue : node,
        long: node.length > 70 || node.includes('\n'),
      });
      return;
    }
    if (Array.isArray(node)) node.forEach((child, index) => walk(child, `${path}.${index}`));
    else if (node && typeof node === 'object') {
      for (const [key, child] of Object.entries(node)) walk(child, `${path}.${key}`);
    }
  };
  walk(BUILT_IN.en[block], block);
  return fields;
}

/** The built-in text of one field in one language (`undefined` = not an editable string). */
export function builtInText(path: string, locale: 'en' | 'es'): string | undefined {
  const value = valueAt(BUILT_IN[locale], path);
  return typeof value === 'string' ? value : undefined;
}

/** The built-in items of a list, both languages zipped, with each card's built-in photo/video. */
export function builtInListItems(list: HomeListDef): HomeListItem[] {
  const enItems = valueAt(BUILT_IN.en, list.path);
  const esItems = valueAt(BUILT_IN.es, list.path);
  if (!Array.isArray(enItems)) return [];
  const esArray = Array.isArray(esItems) ? esItems : [];

  return enItems.map((enItem, index) => {
    const esItem = esArray[index];
    if (list.kind === 'strings') {
      return {
        text: { en: String(enItem ?? ''), es: typeof esItem === 'string' ? esItem : '' },
      };
    }
    const enObj = (enItem ?? {}) as Tree;
    const esObj = (esItem ?? {}) as Tree;
    const fields: Record<string, Bilingual> = {};
    for (const field of list.fields ?? []) {
      fields[field] = {
        en: typeof enObj[field] === 'string' ? (enObj[field] as string) : '',
        es: typeof esObj[field] === 'string' ? (esObj[field] as string) : '',
      };
    }
    const item: HomeListItem = { fields };
    if (list.photos?.length) {
      // Ambassadors pad their ninth card with the first portrait (see AmbassadorsSection).
      const photos = list.ambassador ? AMBASSADOR_PHOTOS : list.photos;
      item.photo = photos[index % photos.length];
    }
    if (list.video) item.videoUrl = ORIGINALS_DEFAULT_VIDEO_URLS[index] ?? null;
    if (list.ambassador) {
      item.regions = Array.isArray(enObj.regions) ? (enObj.regions as string[]) : [];
      item.countryCode = typeof enObj.countryCode === 'string' ? enObj.countryCode : '';
    }
    return item;
  });
}
