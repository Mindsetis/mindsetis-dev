import 'server-only';

import { createClient } from '@supabase/supabase-js';
import { unstable_cache } from 'next/cache';

import type { Database } from '@/lib/supabase/types.gen';

import type { HomeBlockContent, SiteLinks } from './catalog';
import { sanitizeHomeBlocks } from './sanitize';

/** Cache tag every home-page save revalidates (`app/[locale]/(app)/admin/home/actions.ts`). */
export const HOME_CONTENT_TAG = 'home-content';

export type HomeBlocksMap = Partial<Record<string, HomeBlockContent>> & { links?: SiteLinks };

/** PostgREST / Postgres codes for "the table isn't there" (migration not applied yet). */
const MISSING_TABLE = new Set(['PGRST205', '42P01']);

/**
 * All `homepage_blocks` rows, cached across requests (tag `home-content`, plus an hourly safety
 * revalidation). Read with a cookie-less publishable-key client: the rows are public (RLS
 * `homepage_blocks_read`), and a cached function must not depend on the visitor's session.
 * Rows are re-shaped by `sanitizeHomeBlocks` before they are cached, so nothing malformed ever
 * reaches the page.
 *
 * A missing table (an environment where the migration isn't applied yet) is cached as "nothing
 * edited", so it doesn't cost a query per page. Any other failure THROWS inside the cache (so it
 * is not cached) and resolves to `{}` outside it — the site then renders its built-in copy.
 */
const readBlocks = unstable_cache(
  async (): Promise<HomeBlocksMap> => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (!url || !key) return {};
    const supabase = createClient<Database>(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await supabase.from('homepage_blocks').select('block, content');
    if (error) {
      if (MISSING_TABLE.has(error.code)) return {};
      throw new Error(`homepage_blocks read failed: ${error.message}`);
    }
    return sanitizeHomeBlocks(
      Object.fromEntries((data ?? []).map((row) => [row.block, row.content])),
    );
  },
  ['homepage-blocks-v2'],
  { tags: [HOME_CONTENT_TAG], revalidate: 3600 },
);

export async function loadHomeBlocks(): Promise<HomeBlocksMap> {
  try {
    return await readBlocks();
  } catch (cause) {
    console.error('[home-content] falling back to the built-in copy:', cause);
    return {};
  }
}
