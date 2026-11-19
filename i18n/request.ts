import { hasLocale } from 'next-intl';
import { getRequestConfig } from 'next-intl/server';

import { routing } from '@/i18n/routing';
import { loadHomeBlocks } from '@/lib/home-content/load';
import { applyHomeOverrides } from '@/lib/home-content/merge';

/**
 * Per-request i18n config (App Router). Loads the matching messages file for the
 * resolved locale, falling back to the default locale for unknown segments.
 *
 * The home page's copy can be edited in the admin panel (`homepage_blocks`, 14.11.2026): the
 * edits are layered over `home.main.*` here, once, so every server and client component renders
 * them without knowing they exist. The read is cached (`lib/home-content/load.ts`) and any
 * failure falls back to the built-in copy.
 */
export default getRequestConfig(async ({ requestLocale }) => {
  const requested = await requestLocale;
  const locale = hasLocale(routing.locales, requested) ? requested : routing.defaultLocale;
  const messages = (await import(`../messages/${locale}.json`)).default as Record<string, unknown>;

  // Never let an edit take the site down: any failure renders the built-in copy.
  let merged = messages;
  try {
    merged = applyHomeOverrides(messages, await loadHomeBlocks(), locale);
  } catch (cause) {
    console.error('[home-content] could not apply home page edits:', cause);
  }

  return { locale, messages: merged };
});
