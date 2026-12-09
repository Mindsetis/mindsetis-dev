'use server';

import { getLocale } from 'next-intl/server';
import { z } from 'zod';

import { createAction } from '@/lib/api';
import { ActionError } from '@/lib/api/errors';
import {
  catalogFiltersSchema,
  catalogHref,
  cleanCatalogFilters,
  parseCatalogParams,
} from '@/lib/catalog/params';
import { loadCatalogPeople } from '@/lib/catalog/query';
import { CATALOG_PAGE_SIZE, type CatalogPage } from '@/lib/catalog/types';
import { notifyTeam } from '@/lib/email/team';
import { assertWithinRateLimit, emailBucket } from '@/lib/rate-limit';
import { createClient } from '@/lib/supabase/server';
import { createClient as createServiceClient } from '@/lib/supabase/service';
import {
  catalogRequestSchema,
  MIN_CATALOG_REQUEST_ELAPSED_MS,
} from '@/lib/validation/catalog-request';

/**
 * "Load more" on the Mindsetters / Members tabs of `/explore`. Open to guests like the page
 * itself; the database function decides who is listed. Rate-limited per IP so the open
 * endpoint can't be used to page through everyone at machine speed.
 */
export const loadMoreCatalogPeople = createAction(
  z.object({
    kind: z.enum(['mindsetter', 'member']),
    filters: catalogFiltersSchema,
    offset: z.number().int().min(0).max(5000),
  }),
  async ({ kind, filters, offset }): Promise<CatalogPage> =>
    loadCatalogPeople(kind, cleanCatalogFilters(filters), { limit: CATALOG_PAGE_SIZE, offset }),
  { rateLimit: { key: 'catalog:load-more', limit: 60, window: '1 m' } },
);

/**
 * The catalog address the form was sent from, rebuilt from its parsed tab / search / filters —
 * so only known values reach the database, never the raw client string. Anything that isn't a
 * catalog address is dropped.
 */
function catalogContext(raw: string | undefined): string | null {
  if (!raw) return null;
  const [path, query = ''] = raw.split('?', 2);
  if (path !== '/explore') return null;
  const params: Record<string, string> = {};
  new URLSearchParams(query).forEach((value, key) => {
    params[key] = value;
  });
  const { tab, filters } = parseCatalogParams(params);
  return catalogHref(tab, filters);
}

/**
 * "Didn't find what you're looking for?" (bottom of `/explore`) → `catalog_requests`, read by the
 * team in the admin panel (/admin/requests). Open to guests, like the catalog.
 *
 * - The account link (`user_id`) comes from the session, never from the form. The email is the
 *   contact address as typed — a signed-in sender may give another one; nothing is sent to it.
 * - Guests pass the bot filters (honeypot `website`, minimum time since the form appeared); a
 *   trip returns the normal success without writing, so a bot can't tell what stopped it.
 * - Limits: per IP (below) and per email address across IPs.
 * - Written through the SERVICE-ROLE client: the table has no client INSERT policy at all (same
 *   path as `ambassador_applications`).
 * - Nothing goes to the sender. The team inbox (`TEAM_INBOX_EMAIL`) gets a notice (09.12.2026,
 *   after the 19.11 call); the admin panel is where requests are handled.
 */
export const submitCatalogRequest = createAction(
  catalogRequestSchema,
  async (input) => {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      const trippedHoneypot = Boolean(input.website && input.website.trim().length > 0);
      // The form always sends its mount time; a guest request without it did not come from the
      // form (a direct call of the action), so it is treated like a too-fast submit (security
      // review 18.11.2026).
      const trippedTiming =
        input.formLoadedAt === undefined ||
        Date.now() - input.formLoadedAt < MIN_CATALOG_REQUEST_ELAPSED_MS;
      if (trippedHoneypot || trippedTiming) {
        console.warn('[catalog.submitCatalogRequest] bot filter tripped:', {
          honeypot: trippedHoneypot,
          timing: trippedTiming,
        });
        return null;
      }
    }

    await assertWithinRateLimit(emailBucket('catalog:request:email', input.email), {
      limit: 5,
      window: '1 d',
    });

    const locale = (await getLocale()) === 'es' ? 'es' : 'en';
    const service = createServiceClient();
    const { data: inserted, error } = await service
      .from('catalog_requests')
      .insert({
        user_id: user?.id ?? null,
        request: input.request,
        email: input.email,
        social_profile: input.socialProfile ?? null,
        catalog_context: catalogContext(input.context),
        locale,
      })
      .select('id')
      .single();
    if (error) {
      console.error('[catalog.submitCatalogRequest] insert failed:', {
        code: error.code,
        message: error.message,
      });
      throw new ActionError(
        'internal_error',
        'Could not send your request right now. Please try again.',
      );
    }
    await notifyTeam({
      kind: 'catalog_request',
      rows: [
        { label: 'From', value: input.email },
        { label: 'Account', value: user ? 'signed in' : 'guest' },
        { label: 'Social profile', value: input.socialProfile },
      ],
      message: input.request,
      adminPath: '/admin/requests',
      dedupKey: `catalog-request:${inserted.id}`,
      replyTo: input.email,
    });
    return null;
  },
  { rateLimit: { key: 'catalog:request', limit: 5, window: '10 m' } },
);
