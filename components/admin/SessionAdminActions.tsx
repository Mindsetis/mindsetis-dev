'use client';

import { Ban, Gavel } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';

import {
  cancelSessionAsAdmin,
  resolveSessionReports,
} from '@/app/[locale]/(app)/admin/sessions/actions';
import { ADMIN_FIELD, ADMIN_PANEL, AdminPanelHeading } from '@/components/admin/ui';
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
import type { ReportOutcome } from '@/lib/validation/admin-sessions';

type Props = {
  sessionId: string;
  status: string;
  openReports: number;
  /** The viewer's team role may cancel sessions (`sessions.manage`: admin, manager). */
  canCancel: boolean;
  /** ...and settle reports (`reports.resolve`: every team role). */
  canResolve: boolean;
};

const MAX_REASON = 500;
const MAX_NOTE = 1000;

/**
 * The admin's actions on one session: cancel it (requested / scheduled; reason required, both
 * people are told by e-mail and in the app) or settle the open reports of a disputed one
 * ("took place" / "did not take place" + note). Each asks for confirmation in a dialog.
 */
export function SessionAdminActions({
  sessionId,
  status,
  openReports,
  canCancel: mayCancel,
  canResolve: mayResolve,
}: Props) {
  const t = useTranslations('admin.session.actions');
  const tErrors = useTranslations('admin.errors');
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [dialog, setDialog] = useState<'cancel' | 'resolve' | null>(null);
  const [reason, setReason] = useState('');
  const [outcome, setOutcome] = useState<ReportOutcome>('took_place');
  const [note, setNote] = useState('');

  const canCancel = mayCancel && (status === 'requested' || status === 'scheduled');
  const canResolve = mayResolve && status === 'disputed';
  if (!canCancel && !canResolve) return null;

  const close = () => {
    setDialog(null);
    setReason('');
    setNote('');
  };

  const done = (message: string) => {
    toast.success(message);
    close();
    router.refresh();
  };

  const submitCancel = () => {
    startTransition(async () => {
      const result = await cancelSessionAsAdmin({ sessionId, reason: reason.trim() });
      if (result.ok) done(t('cancelDone'));
      else
        toast.error(
          result.error.fieldErrors?.reason?.[0] ?? result.error.message ?? tErrors('generic'),
        );
    });
  };

  const submitResolve = () => {
    startTransition(async () => {
      const result = await resolveSessionReports({
        sessionId,
        outcome,
        note: note.trim() || undefined,
      });
      if (result.ok) done(t('resolveDone'));
      else toast.error(result.error.message || tErrors('generic'));
    });
  };

  return (
    <section className={cn(ADMIN_PANEL, 'flex flex-col gap-5 p-5 sm:p-6')}>
      <AdminPanelHeading icon={<Gavel />} title={t('title')} />
      <div className="flex flex-wrap gap-3">
        {canResolve ? (
          <Button
            type="button"
            size="sm"
            className="h-10 px-4 text-sm"
            onClick={() => setDialog('resolve')}
          >
            <Gavel aria-hidden="true" />
            {t('resolve', { count: openReports })}
          </Button>
        ) : null}
        {canCancel ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-10 border-error/60 px-4 text-sm text-error hover:border-error hover:bg-error/10 hover:text-error"
            onClick={() => setDialog('cancel')}
          >
            <Ban aria-hidden="true" />
            {t('cancel')}
          </Button>
        ) : null}
      </div>

      <Dialog open={dialog === 'cancel'} onOpenChange={(open) => !open && !isPending && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('cancelTitle')}</DialogTitle>
            <DialogDescription>{t('cancelBody')}</DialogDescription>
          </DialogHeader>
          <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">
            {t('reasonLabel')}
            <textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={MAX_REASON}
              rows={4}
              required
              className={cn(ADMIN_FIELD, 'h-auto py-2')}
            />
            <span className="text-xs">{t('reasonHint', { max: MAX_REASON })}</span>
          </label>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" disabled={isPending} onClick={close}>
              {t('back')}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={isPending || reason.trim().length === 0}
              onClick={submitCancel}
            >
              {t('cancelConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === 'resolve'} onOpenChange={(open) => !open && !isPending && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('resolveTitle')}</DialogTitle>
            <DialogDescription>{t('resolveBody')}</DialogDescription>
          </DialogHeader>
          <fieldset className="flex flex-col gap-2">
            <legend className="sr-only">{t('outcomeLabel')}</legend>
            {(['took_place', 'did_not_take_place'] as const).map((value) => (
              <label
                key={value}
                className={cn(
                  'flex cursor-pointer flex-col gap-0.5 rounded-lg border p-3 text-sm',
                  outcome === value ? 'border-primary bg-primary/[0.08]' : 'border-white/15',
                )}
              >
                <span className="flex items-center gap-2 font-bold text-foreground">
                  <input
                    type="radio"
                    name="outcome"
                    value={value}
                    checked={outcome === value}
                    onChange={() => setOutcome(value)}
                    className="accent-primary"
                  />
                  {t(`outcome.${value}`)}
                </span>
                <span className="pl-6 text-muted-foreground">{t(`outcomeHint.${value}`)}</span>
              </label>
            ))}
          </fieldset>
          <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">
            {t('noteLabel')}
            <textarea
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxLength={MAX_NOTE}
              rows={3}
              className={cn(ADMIN_FIELD, 'h-auto py-2')}
            />
          </label>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" disabled={isPending} onClick={close}>
              {t('back')}
            </Button>
            <Button type="button" size="sm" disabled={isPending} onClick={submitResolve}>
              {t('resolveConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
