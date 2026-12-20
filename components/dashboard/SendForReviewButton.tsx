'use client';

import { useTranslations } from 'next-intl';
import { useTransition } from 'react';

import { requestCatalogReview } from '@/app/[locale]/(app)/dashboard/review-actions';
import { useUnsavedChanges } from '@/components/dashboard/unsaved-changes';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/sonner';
import { useRouter } from '@/i18n/navigation';

/**
 * "Send for review again" in the "needs changes" banner. The team would review what is SAVED, so
 * with unsaved edits on the page it asks to save first instead of sending the old version.
 */
export function SendForReviewButton() {
  const t = useTranslations('dashboard.catalogReview');
  const router = useRouter();
  const { isDirty } = useUnsavedChanges();
  const [isPending, startTransition] = useTransition();

  const send = () => {
    if (isDirty) {
      toast.error(t('resendSaveFirst'));
      return;
    }
    startTransition(async () => {
      const result = await requestCatalogReview({});
      if (!result.ok) {
        toast.error(t('resendFailed'));
        return;
      }
      if (result.data.status === 'not_ready') {
        toast.error(t('resendNotReady'));
        return;
      }
      // `not_rejected` = the team has decided meanwhile: the refreshed page shows it.
      if (result.data.status !== 'not_rejected') toast.success(t('resendSent'));
      router.refresh();
    });
  };

  return (
    <Button type="button" size="sm" variant="primary" disabled={isPending} onClick={send}>
      {t('resend')}
    </Button>
  );
}
