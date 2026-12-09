'use server';

import { revalidatePath } from 'next/cache';

import { createAction } from '@/lib/api';
import { ActionError } from '@/lib/api/errors';
import { requireStaffPermission } from '@/lib/auth/guards';
import { createClient } from '@/lib/supabase/server';
import { adminReviewHiddenSchema } from '@/lib/validation/admin-sessions';

/**
 * Hide / restore a session review (01.12.2026). `reviews.moderate` is re-checked here; the
 * `admin_set_review_hidden` SQL function checks it again and writes the activity log. No e-mail.
 */
export const setReviewHidden = createAction(
  adminReviewHiddenSchema,
  async ({ reviewId, hidden, reason }) => {
    await requireStaffPermission('reviews.moderate');
    const supabase = await createClient();
    if (!hidden) {
      // A review of a session that was cancelled as "did not take place" is hidden automatically
      // and must stay hidden; hiding is always allowed.
      const { data: review } = await supabase
        .from('session_reviews')
        .select('session_id')
        .eq('id', reviewId)
        .maybeSingle();
      if (review) {
        const { data: session } = await supabase
          .from('sessions')
          .select('status')
          .eq('id', review.session_id)
          .maybeSingle();
        if (session?.status === 'cancelled') {
          throw new ActionError(
            'conflict',
            'This review cannot be restored: its session was cancelled because it did not take place.',
          );
        }
      }
    }
    const { error } = await supabase.rpc('admin_set_review_hidden', {
      p_review: reviewId,
      p_hidden: hidden,
      p_reason: hidden ? (reason ?? '') : '',
    });
    if (error) {
      if (error.code === '42501') throw new ActionError('forbidden', 'Not allowed.');
      if (error.code === 'P0002') throw new ActionError('not_found', 'Review not found.');
      if (error.code === '22023') throw new ActionError('validation_error', error.message);
      console.error('[admin reviews] set hidden:', error.message);
      throw new ActionError('internal_error', 'Something went wrong. Please try again.');
    }
    revalidatePath('/[locale]/admin', 'layout');
    // The Mindsetter's public page lists visible reviews.
    revalidatePath('/[locale]/mindsetters/[username]', 'page');
    return { hidden };
  },
  { rateLimit: { key: 'admin:reviews', limit: 60, window: '10 m' } },
);
