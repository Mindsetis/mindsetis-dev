'use client';

import { Eye, EyeOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';

import { setReviewHidden } from '@/app/[locale]/(app)/admin/reviews/actions';
import { ADMIN_FIELD } from '@/components/admin/ui';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { toast } from '@/components/ui/sonner';
import { useRouter } from '@/i18n/navigation';
import { cn } from '@/lib/utils';

const MAX_REASON = 500;

/**
 * Hide / restore one review. Hiding asks for a reason (optional, kept in the activity log);
 * restoring is one click. Refreshes the page so the row shows the new state.
 */
export function ReviewHideButton({ reviewId, hidden }: { reviewId: string; hidden: boolean }) {
  const t = useTranslations('admin.reviews');
  const tErrors = useTranslations('admin.errors');
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');

  const run = (nextHidden: boolean, why?: string) => {
    startTransition(async () => {
      const result = await setReviewHidden({ reviewId, hidden: nextHidden, reason: why });
      if (result.ok) {
        toast.success(t(nextHidden ? 'hiddenDone' : 'unhiddenDone'));
        setOpen(false);
        setReason('');
        router.refresh();
      } else {
        toast.error(result.error.message || tErrors('generic'));
      }
    });
  };

  if (hidden) {
    return (
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-9 px-3 text-xs"
        disabled={isPending}
        onClick={() => run(false)}
      >
        <Eye aria-hidden="true" />
        {t('unhide')}
      </Button>
    );
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-9 border-error/60 px-3 text-xs text-error hover:border-error hover:bg-error/10 hover:text-error"
        disabled={isPending}
        onClick={() => setOpen(true)}
      >
        <EyeOff aria-hidden="true" />
        {t('hide')}
      </Button>
      <Dialog open={open} onOpenChange={(next) => !isPending && setOpen(next)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('hideTitle')}</DialogTitle>
            <DialogDescription>{t('hideBody')}</DialogDescription>
          </DialogHeader>
          <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">
            {t('reasonLabel')}
            <textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={MAX_REASON}
              rows={3}
              className={cn(ADMIN_FIELD, 'h-auto py-2')}
            />
          </label>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isPending}
              onClick={() => setOpen(false)}
            >
              {t('cancel')}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={isPending}
              onClick={() => run(true, reason.trim() || undefined)}
            >
              {t('hideConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
