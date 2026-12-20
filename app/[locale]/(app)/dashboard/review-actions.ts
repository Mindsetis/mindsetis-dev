'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { createAction } from '@/lib/api';
import { ActionError } from '@/lib/api/errors';
import { requireUser } from '@/lib/auth/guards';
import { notifyTeamProfileResubmitted } from '@/lib/moderation/server';
import { createClient } from '@/lib/supabase/server';

/**
 * "Send for review again" after a rejection (client call 10.12.2026). `request_catalog_review()`
 * works only on the caller's own rejected, complete, not blocked profile and once per rejection; the page
 * stays hidden until the team decides. The team hears about it by email.
 */
export const requestCatalogReview = createAction(
  z.object({}),
  async () => {
    const user = await requireUser();
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('request_catalog_review');
    if (error) {
      if (error.code === '42501') {
        throw new ActionError('forbidden', 'Your account can’t do this.');
      }
      console.error('[catalog-review] request failed:', error.message);
      throw new ActionError('internal_error', 'Could not send your profile for review.');
    }
    if (data === 'sent') await notifyTeamProfileResubmitted(user.id);
    revalidatePath('/[locale]/dashboard', 'layout');
    return { status: data };
  },
  { rateLimit: { key: 'catalog-review:request', limit: 10, window: '10 m' } },
);
