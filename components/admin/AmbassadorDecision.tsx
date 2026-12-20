'use client';

import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';

import { setAmbassadorStatus } from '@/app/[locale]/(app)/admin/actions';
import { LetterDialog } from '@/components/admin/LetterDialog';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/sonner';
import { useRouter } from '@/i18n/navigation';
import type { AmbassadorStatus } from '@/lib/validation/admin';
import { type Letter, letterName } from '@/lib/validation/letters';

type Decision = 'approved' | 'rejected';

/**
 * The team's answer to one ambassador application: Accept / Decline open a ready email that can be
 * edited (or switched off) before it goes out; the quiet third button only moves the application
 * between New and Reviewed and sends nothing.
 */
export function AmbassadorDecision({
  applicationId,
  status,
  name,
  firstName,
  email,
  hasAccount,
}: {
  applicationId: string;
  status: AmbassadorStatus;
  name: string;
  firstName: string;
  email: string;
  hasAccount: boolean;
}) {
  const t = useTranslations('admin.ambassadors');
  const tLetters = useTranslations('admin.letters');
  const tErrors = useTranslations('admin.errors');
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [decision, setDecision] = useState<Decision | null>(null);

  const save = (next: AmbassadorStatus, letter?: Letter) => {
    startTransition(async () => {
      const result = await setAmbassadorStatus({ applicationId, status: next, letter });
      if (!result.ok) {
        toast.error(result.error.message || tErrors('generic'));
        return;
      }
      setDecision(null);
      if (result.data.emailed === false) toast.warning(t('savedNoEmail'));
      else if (result.data.emailed) {
        toast.success(next === 'approved' ? t('acceptSaved') : t('declineSaved'));
      } else toast.success(t('saved'));
      router.refresh();
    });
  };

  const dialog = (kind: Decision) => {
    const accept = kind === 'approved';
    const draft = accept ? 'ambassadorAccepted' : 'ambassadorDeclined';
    return (
      <LetterDialog
        open={decision === kind}
        onOpenChange={(open) => setDecision(open ? kind : null)}
        title={t(accept ? 'acceptTitle' : 'declineTitle', { name })}
        description={t(accept ? 'acceptBody' : 'declineBody')}
        draft={{
          subject: tLetters(`drafts.${draft}.subject`),
          body: tLetters(`drafts.${draft}.body`, {
            name: letterName(firstName, tLetters('noName')),
          }),
        }}
        notice={accept && !hasAccount ? t('noAccount', { email }) : undefined}
        confirmLabel={t(accept ? 'acceptConfirm' : 'declineConfirm')}
        confirmWithoutEmailLabel={t(accept ? 'acceptConfirmNoEmail' : 'declineConfirmNoEmail')}
        danger={!accept}
        isPending={isPending}
        onSubmit={({ letter }) => save(kind, letter ?? undefined)}
      />
    );
  };

  const small = 'h-10 px-4 text-sm';
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
      {status !== 'approved' ? (
        <Button
          type="button"
          size="sm"
          variant="primary"
          className={small}
          disabled={isPending}
          onClick={() => setDecision('approved')}
        >
          {t('accept')}
        </Button>
      ) : null}
      {status !== 'rejected' ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className={small}
          disabled={isPending}
          onClick={() => setDecision('rejected')}
        >
          {t('decline')}
        </Button>
      ) : null}
      <button
        type="button"
        disabled={isPending}
        onClick={() => save(status === 'new' ? 'reviewed' : 'new')}
        className="h-10 cursor-pointer px-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60"
      >
        {status === 'new' ? t('markReviewed') : t('backToNew')}
      </button>
      {dialog('approved')}
      {dialog('rejected')}
    </div>
  );
}
