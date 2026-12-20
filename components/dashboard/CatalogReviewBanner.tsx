import { Hourglass, ShieldAlert } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { GuardedLink } from '@/components/dashboard/GuardedLink';
import { SendForReviewButton } from '@/components/dashboard/SendForReviewButton';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { createClient } from '@/lib/supabase/server';

/**
 * The team's catalog review, as the person sees it at the top of the cabinet (09.12.2026,
 * `docs/moderation-order-roles.md`): once the profile is complete and waits, a calm note that it
 * will appear in Explore after the team has looked at it (nothing while it's still being filled
 * in — it isn't in the team's queue yet); when it was not approved, the team's note, a way to the
 * profile editor and "Send for review again" (15.12.2026; once per rejection, then a calm "back in
 * review" note). Approved or blocked → nothing. Same `Alert` slot as the photo / status banners.
 *
 * `my_catalog_review()` answers for the signed-in person only (the note lives in a staff-only
 * table); a failed read shows nothing.
 */
export async function CatalogReviewBanner() {
  const supabase = await createClient();
  const { data: rows } = await supabase.rpc('my_catalog_review');
  const review = rows?.[0];
  if (!review || review.status === 'approved') return null;
  if (review.status === 'pending' && !review.ready) return null;

  const t = await getTranslations('dashboard.catalogReview');

  if (review.status === 'rejected' && !review.resubmitted_at) {
    const note = review.note?.trim();
    return (
      <Alert variant="destructive">
        <ShieldAlert aria-hidden="true" />
        <AlertTitle>{t('rejectedTitle')}</AlertTitle>
        <AlertDescription>
          <p>{t('rejectedBody')}</p>
          {note ? (
            <p className="mt-1 break-words whitespace-pre-line">{t('rejectedNote', { note })}</p>
          ) : null}
          <div className="mt-2 flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline">
              <GuardedLink href="/dashboard/profile">{t('rejectedCta')}</GuardedLink>
            </Button>
            <SendForReviewButton />
          </div>
        </AlertDescription>
      </Alert>
    );
  }

  const again = review.status === 'rejected';
  return (
    <Alert>
      <Hourglass aria-hidden="true" />
      <AlertTitle>{t(again ? 'resubmittedTitle' : 'pendingTitle')}</AlertTitle>
      <AlertDescription>
        <p>{t(again ? 'resubmittedBody' : 'pendingBody')}</p>
      </AlertDescription>
    </Alert>
  );
}
