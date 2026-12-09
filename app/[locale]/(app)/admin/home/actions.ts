'use server';

import { revalidatePath, revalidateTag } from 'next/cache';
import { createTranslator } from 'next-intl';
import { z } from 'zod';

import type { AdminUserRow } from '@/lib/admin/queries';
import { createAction } from '@/lib/api';
import { ActionError } from '@/lib/api/errors';
import { requireStaffPermission } from '@/lib/auth/guards';
import {
  AMBASSADOR_COUNTRIES,
  AMBASSADOR_REGIONS,
  type Bilingual,
  HOME_BLOCKS,
  type HomeBlockContent,
  type HomeListItem,
  listsOfBlock,
  safeCardLink,
  safeHttpsUrl,
  safeSocialLink,
  type SiteLinks,
  SOCIAL_LINK_KEYS,
  TOP_MINDSETTERS_CARDS,
} from '@/lib/home-content/catalog';
import { builtInListItems, builtInText, textFieldsOfBlock } from '@/lib/home-content/defaults';
import { HOME_CONTENT_TAG } from '@/lib/home-content/load';
import { createClient } from '@/lib/supabase/server';
import { isSupportedVideoUrl } from '@/lib/video-embed';

/**
 * Admin → Home page (14.11.2026). Every action re-checks `site.edit` (admin, manager); RLS lets
 * only those roles write and the database logs each change (`home.edit`). Writes go through the
 * admin's own session — no service role. After a save the cached home content is revalidated,
 * so the site shows the edit on the next request.
 */

const MAX_TEXT = 4000;

const bilingualInput = z.object({
  en: z.string().max(MAX_TEXT).default(''),
  es: z.string().max(MAX_TEXT).default(''),
});

const listItemInput = z.object({
  fields: z.record(z.string().max(40), bilingualInput).optional(),
  text: bilingualInput.optional(),
  photo: z.string().max(200).optional(),
  videoUrl: z.string().max(500).nullable().optional(),
  regions: z.array(z.string().max(20)).max(10).optional(),
  countryCode: z.string().max(2).optional(),
});

const saveHomeBlockSchema = z.object({
  block: z.enum(HOME_BLOCKS),
  texts: z.record(z.string().max(200), bilingualInput).default({}),
  lists: z.record(z.string().max(60), z.array(listItemInput).max(60)).default({}),
  videoUrl: z.string().max(500).optional(),
  mindsetterIds: z.array(z.string().uuid()).max(20).optional(),
  cardLinks: z.array(z.string().max(300)).max(TOP_MINDSETTERS_CARDS).optional(),
});

type FieldErrors = Record<string, string[]>;

// Plain English like the rest of the admin's server messages; the editor shows them as-is.
const ICU_ERROR = 'Keep the {placeholders} and <tags> exactly as in the built-in text.';
const VIDEO_ERROR = 'Enter a YouTube or Vimeo link.';
const URL_ERROR = 'Enter a full https:// link.';
const SOCIAL_ERROR = "Enter an https:// link to this network's own site.";
const REQUIRED_ERROR = 'Fill in the English text.';
const CARD_LINK_ERROR =
  'Enter a page of this site starting with / (for example /mindsetters/anna) or a full https:// link.';

const ARG = /\{\s*([A-Za-z_][\w]*)\s*[,}]/g;
const TAG = /<\/?([A-Za-z][\w-]*)\s*\/?>/g;

function namesOf(text: string, pattern: RegExp): string[] {
  return [...new Set([...text.matchAll(pattern)].map((match) => match[1]!))].sort();
}

/**
 * An edited text must keep the built-in one's ICU placeholders (`{count}`) and rich-text tags
 * (`<b>…</b>`), and must parse — otherwise next-intl would render a fallback instead of the copy.
 */
function icuProblem(builtIn: string, value: string, locale: string): boolean {
  const args = namesOf(builtIn, ARG);
  const tags = namesOf(builtIn, TAG);
  if (args.join() !== namesOf(value, ARG).join()) return true;
  if (tags.join() !== namesOf(value, TAG).join()) return true;

  let failed = false;
  const t = createTranslator({
    locale,
    messages: { v: value },
    onError: () => {
      failed = true;
    },
  });
  try {
    t.markup('v', {
      ...Object.fromEntries(args.map((name) => [name, 1])),
      ...Object.fromEntries(tags.map((tag) => [tag, (chunks: string) => chunks])),
    } as never);
  } catch {
    failed = true;
  }
  return failed;
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function cleanBilingual(value: Bilingual | undefined): Bilingual {
  return { en: value?.en?.trim() ?? '', es: value?.es?.trim() ?? '' };
}

/** A list with every text trimmed — how a built-in list compares against a submitted one. */
function canonicalList(items: HomeListItem[]): HomeListItem[] {
  return items.map((item) => ({
    ...item,
    ...(item.text ? { text: cleanBilingual(item.text) } : {}),
    ...(item.fields
      ? {
          fields: Object.fromEntries(
            Object.entries(item.fields).map(([key, value]) => [key, cleanBilingual(value)]),
          ),
        }
      : {}),
  }));
}

/** The row's own size limit (the table CHECK is 256 KB) — reported as a field-level message. */
const MAX_CONTENT_CHARS = 200_000;

async function revalidateHome() {
  revalidateTag(HOME_CONTENT_TAG);
  // Footer links live on every page; the home copy on the home page.
  revalidatePath('/[locale]', 'layout');
}

export const saveHomeBlock = createAction(saveHomeBlockSchema, async (input) => {
  await requireStaffPermission('site.edit');
  const errors: FieldErrors = {};
  const content: HomeBlockContent = {};

  // --- Texts: only real edits are stored; each must stay valid ICU.
  const known = new Set(textFieldsOfBlock(input.block).map((field) => field.path));
  const texts: Record<string, Bilingual> = {};
  for (const [path, value] of Object.entries(input.texts)) {
    if (!known.has(path)) continue;
    const stored: Bilingual = {};
    for (const locale of ['en', 'es'] as const) {
      // Stored as typed — not trimmed: some built-in strings end in a space on purpose (the text
      // before an inline "Privacy Policy" link), and trimming would glue the words together.
      const text = value[locale];
      const builtIn = builtInText(path, locale) ?? builtInText(path, 'en') ?? '';
      if (!text.trim() || text.trim() === builtIn.trim()) continue;
      if (icuProblem(builtIn, text, locale)) {
        errors[`texts.${path}.${locale}`] = [ICU_ERROR];
        continue;
      }
      stored[locale] = text;
    }
    if (stored.en || stored.es) texts[path] = stored;
  }
  if (Object.keys(texts).length) content.texts = texts;

  // --- Lists: validated per list definition; a list equal to the built-in one is not stored.
  const lists: Record<string, HomeListItem[]> = {};
  for (const list of listsOfBlock(input.block)) {
    const submitted = input.lists[list.path];
    if (!submitted) continue;
    if (submitted.length > list.max) {
      errors[`lists.${list.path}`] = [`At most ${list.max} items.`];
      continue;
    }
    // An empty list would leave an empty carousel / FAQ on the page.
    if (submitted.length === 0) {
      errors[`lists.${list.path}`] = ['Keep at least one item.'];
      continue;
    }
    const items: HomeListItem[] = submitted.map((raw, index) => {
      const at = `lists.${list.path}.${index}`;
      if (list.kind === 'strings') {
        const text = cleanBilingual(raw.text);
        if (!text.en) errors[`${at}.text.en`] = [REQUIRED_ERROR];
        return { text };
      }
      const fields: Record<string, Bilingual> = {};
      for (const field of list.fields ?? []) {
        fields[field] = cleanBilingual(raw.fields?.[field]);
        if (!fields[field].en) errors[`${at}.${field}.en`] = [REQUIRED_ERROR];
      }
      const item: HomeListItem = { fields };
      if (list.photos?.length) {
        item.photo = raw.photo && list.photos.includes(raw.photo) ? raw.photo : list.photos[0];
      }
      if (list.video) {
        const url = raw.videoUrl?.trim() || null;
        const safe = url ? safeHttpsUrl(url) : null;
        if (url && !safe) errors[`${at}.videoUrl`] = [URL_ERROR];
        item.videoUrl = safe;
      }
      if (list.ambassador) {
        item.regions = (raw.regions ?? []).filter((region) =>
          (AMBASSADOR_REGIONS as readonly string[]).includes(region),
        );
        item.countryCode = (AMBASSADOR_COUNTRIES as readonly string[]).includes(
          raw.countryCode ?? '',
        )
          ? raw.countryCode
          : AMBASSADOR_COUNTRIES[0];
      }
      return item;
    });
    if (!sameJson(items, canonicalList(builtInListItems(list)))) lists[list.path] = items;
  }
  if (Object.keys(lists).length) content.lists = lists;

  // --- Block extras.
  if (input.block === 'whatIsMindsetis' && input.videoUrl !== undefined) {
    const url = input.videoUrl.trim();
    if (url && !isSupportedVideoUrl(url)) errors.videoUrl = [VIDEO_ERROR];
    if (url) content.videoUrl = url;
  }

  const supabase = await createClient();
  if (input.block === 'topMindsetters' && input.mindsetterIds?.length) {
    const ids = [...new Set(input.mindsetterIds)];
    const { data: rows } = await supabase.from('profiles').select('id, account_type').in('id', ids);
    const mindsetters = new Set(
      (rows ?? []).filter((row) => row.account_type === 'mindsetter').map((row) => row.id),
    );
    const kept = ids.filter((id) => mindsetters.has(id));
    if (kept.length) content.mindsetterIds = kept;
  }
  // Where each built-in card leads; '' keeps the default. Stored only when one is set.
  if (input.block === 'topMindsetters' && input.cardLinks) {
    const links = input.cardLinks.map((link, index) => {
      const value = link.trim();
      if (value && !safeCardLink(value)) errors[`cardLinks.${index}`] = [CARD_LINK_ERROR];
      return value;
    });
    if (links.some(Boolean)) content.cardLinks = links;
  }

  if (JSON.stringify(content).length > MAX_CONTENT_CHARS) {
    throw new ActionError(
      'validation_error',
      'This block holds too much text. Shorten some cards or answers.',
    );
  }
  if (Object.keys(errors).length) {
    throw new ActionError('validation_error', 'Some fields need fixing.', errors);
  }

  const { error } = await supabase
    .from('homepage_blocks')
    .upsert({ block: input.block, content }, { onConflict: 'block' });
  if (error) {
    console.error('[admin/home] save failed:', error.message);
    throw new ActionError('internal_error', 'Could not save the home page. Please try again.');
  }

  await revalidateHome();
  return {};
});

const saveSiteLinksSchema = z.object(
  Object.fromEntries(
    SOCIAL_LINK_KEYS.map((key) => [key, z.string().max(500).default('')]),
  ) as Record<(typeof SOCIAL_LINK_KEYS)[number], z.ZodDefault<z.ZodString>>,
);

export const saveSiteLinks = createAction(saveSiteLinksSchema, async (input) => {
  await requireStaffPermission('site.edit');
  const errors: FieldErrors = {};
  const links: SiteLinks = {};
  for (const key of SOCIAL_LINK_KEYS) {
    const url = input[key].trim();
    if (!url) continue;
    // https, no credentials, and on that network's own domain (no look-alike in the footer).
    const safe = safeSocialLink(key, url);
    if (!safe) errors[key] = [SOCIAL_ERROR];
    else links[key] = safe;
  }
  if (Object.keys(errors).length) {
    throw new ActionError('validation_error', 'Some fields need fixing.', errors);
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from('homepage_blocks')
    .upsert({ block: 'links', content: links }, { onConflict: 'block' });
  if (error) {
    console.error('[admin/home] links save failed:', error.message);
    throw new ActionError('internal_error', 'Could not save the links. Please try again.');
  }

  await revalidateHome();
  return {};
});

export type MindsetterOption = {
  id: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  isPublic: boolean;
};

/** Mindsetters matching a name / nickname / email, for the Top Mindsetters picker. */
export const searchMindsetters = createAction(
  z.object({ q: z.string().trim().min(1).max(120) }),
  async ({ q }): Promise<MindsetterOption[]> => {
    await requireStaffPermission('site.edit');
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('staff_list_users', {
      p_search: q,
      p_account_type: 'mindsetter',
      p_limit: 10,
    });
    if (error) {
      console.error('[admin/home] mindsetter search failed:', error.message);
      return [];
    }
    return ((data ?? []) as AdminUserRow[]).map((row) => ({
      id: row.id,
      name: [row.full_name, row.last_name].filter(Boolean).join(' ').trim() || `@${row.username}`,
      username: row.username,
      avatarUrl: row.avatar_url,
      isPublic: row.is_public,
    }));
  },
);
