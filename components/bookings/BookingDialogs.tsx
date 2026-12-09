'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';

import {
  acceptSessionRequest,
  cancelSession,
  declineSessionRequest,
} from '@/app/[locale]/(app)/dashboard/bookings/actions';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from '@/components/ui/sonner';
import { Textarea } from '@/components/ui/textarea';
import { useValidationMessage } from '@/components/ui/use-validation-message';
import { useRouter } from '@/i18n/navigation';
import type { ErrorCode } from '@/lib/api/result';
import { vmsg } from '@/lib/validation/messages';
import { acceptLinkFieldsSchema } from '@/lib/validation/sessions';

/**
 * Dialogs of the cabinet Bookings screen (FREE 1:1 sessions): accept (meeting link), decline,
 * cancel (a session or a request) and "the room isn't open yet". Cancel wording is for FREE
 * sessions: no refunds, no time conditions — either side may cancel any time before the start.
 *
 * Server errors are mapped from `error.code` to localized text; the English server message is
 * never shown.
 */

/** Maps an action failure code to a `bookings.errors.*` key. */
export function errorKey(
  code: ErrorCode,
): 'conflict' | 'forbidden' | 'notFound' | 'rateLimited' | 'generic' {
  switch (code) {
    case 'conflict':
      return 'conflict';
    case 'forbidden':
      return 'forbidden';
    case 'not_found':
      return 'notFound';
    case 'rate_limited':
      return 'rateLimited';
    default:
      return 'generic';
  }
}

/** The session changed or vanished since the page loaded — refresh rather than retry. */
export function isStale(code: ErrorCode): boolean {
  return code === 'conflict' || code === 'not_found';
}

export type DialogBaseProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/**
 * `DialogContent` classes that turn the centred dialog into a bottom sheet below `sm` (the mobile
 * designs of Change the time / review / report are sheets). Scrolls inside itself when tall.
 */
export const SHEET_CLASS =
  'max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:max-h-[92dvh] max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:overflow-y-auto max-sm:rounded-b-none max-sm:rounded-t-3xl';

export function ErrorLine({ id, message }: { id: string; message: string | null }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="text-sm text-error">
      {message}
    </p>
  );
}

// ---------------------------------------------------------------------------
// Accept
// ---------------------------------------------------------------------------

type AcceptFields = z.input<typeof acceptLinkFieldsSchema>;

type AcceptDialogProps = DialogBaseProps & {
  sessionId: string;
  personName: string;
  /** Already formatted "Mon, 12 Aug · 14:00 GMT+3". */
  when: string;
  defaultLink: string;
  /** The app makes a Google Meet link itself (`docs/google-meet.md`): no link needed by default. */
  autoMeet: boolean;
};

function AcceptForm({
  sessionId,
  defaultLink,
  autoMeet,
  onOpenChange,
}: Omit<AcceptDialogProps, 'open' | 'personName' | 'when'>) {
  const t = useTranslations('bookings');
  const tValidation = useValidationMessage();
  const router = useRouter();
  const [saveAsDefault, setSaveAsDefault] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  // With automatic Google Meet the link field stays hidden unless the Mindsetter picks their own
  // link — or Google failed and the server asks for one.
  const [ownLink, setOwnLink] = useState(!autoMeet);
  /** The server's message for the link field (e.g. Google failed) — kept outside the form, so it
   *  survives the field appearing. */
  const [serverLinkError, setServerLinkError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    clearErrors,
    formState: { errors, isSubmitting },
  } = useForm<AcceptFields>({
    resolver: zodResolver(acceptLinkFieldsSchema),
    defaultValues: { meetingUrl: defaultLink },
    // A hidden field is neither validated nor sent.
    shouldUnregister: true,
  });

  const onSubmit = handleSubmit(async ({ meetingUrl }) => {
    setServerError(null);
    setServerLinkError(null);
    const link = ownLink ? (meetingUrl ?? '').trim() : '';
    if (ownLink && !link) {
      setError('meetingUrl', { message: vmsg('meetingUrlInvalid') });
      return;
    }
    const result = await acceptSessionRequest({
      sessionId,
      meetingUrl: link || undefined,
      saveAsDefault: Boolean(link) && saveAsDefault,
    });
    if (!result.ok) {
      const fieldMessage = result.error.fieldErrors?.meetingUrl?.[0];
      if (result.error.code === 'validation_error' && fieldMessage) {
        setOwnLink(true);
        setServerLinkError(fieldMessage);
        return;
      }
      if (isStale(result.error.code)) {
        // The request changed meanwhile (expired, cancelled): say so and show the real list.
        toast.error(t(`errors.${errorKey(result.error.code)}`));
        onOpenChange(false);
        router.refresh();
        return;
      }
      setServerError(t(`errors.${errorKey(result.error.code)}`));
      return;
    }
    toast.success(t('toast.accepted'));
    onOpenChange(false);
  });

  const linkMessage = errors.meetingUrl?.message ?? serverLinkError;
  const linkError = linkMessage ? tValidation(linkMessage) : null;

  const switchClass =
    'w-fit cursor-pointer rounded-sm text-tiny text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring';

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      {ownLink ? (
        <>
          <div className="flex flex-col gap-2">
            <Label htmlFor="booking-accept-link">
              {t('accept.linkLabel')} <span className="text-primary">*</span>
            </Label>
            <Input
              id="booking-accept-link"
              type="url"
              inputMode="url"
              autoComplete="off"
              autoFocus
              placeholder={t('accept.linkPlaceholder')}
              aria-required="true"
              aria-invalid={!!linkError}
              aria-describedby={`booking-accept-link-hint${linkError ? ' booking-accept-link-error' : ''}`}
              {...register('meetingUrl')}
            />
            <p id="booking-accept-link-hint" className="text-tiny text-muted-foreground">
              {autoMeet ? t('accept.linkHintOwn') : t('accept.linkHint')}
            </p>
            <ErrorLine id="booking-accept-link-error" message={linkError} />
            {autoMeet ? (
              <button
                type="button"
                className={switchClass}
                onClick={() => {
                  clearErrors('meetingUrl');
                  setServerLinkError(null);
                  setOwnLink(false);
                }}
              >
                {t('accept.useAutoMeet')}
              </button>
            ) : null}
          </div>

          <div className="flex items-center gap-3">
            <Checkbox
              id="booking-accept-default"
              checked={saveAsDefault}
              onCheckedChange={setSaveAsDefault}
            />
            <label
              htmlFor="booking-accept-default"
              className="cursor-pointer text-base text-foreground"
            >
              {t('accept.saveAsDefault')}
            </label>
          </div>
        </>
      ) : (
        <div className="flex flex-col gap-2 rounded-xl border border-[#2a2a2a] bg-white/[0.03] p-4">
          <p className="text-base text-foreground">{t('accept.autoMeet')}</p>
          <button type="button" className={switchClass} onClick={() => setOwnLink(true)}>
            {t('accept.useOwnLink')}
          </button>
        </div>
      )}

      <ErrorLine id="booking-accept-error" message={serverError} />

      <DialogFooter>
        <Button type="button" variant="outline" size="lg" onClick={() => onOpenChange(false)}>
          {t('accept.back')}
        </Button>
        <Button type="submit" variant="primary" size="lg" disabled={isSubmitting}>
          {t('accept.submit')}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function AcceptDialog({ open, onOpenChange, ...rest }: AcceptDialogProps) {
  const t = useTranslations('bookings');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[560px]">
        <DialogHeader>
          <DialogTitle>{t('accept.title')}</DialogTitle>
          <DialogDescription>
            {t('accept.description', { name: rest.personName, when: rest.when })}
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so the form starts fresh (and re-reads the default link). */}
        {open ? (
          <AcceptForm
            sessionId={rest.sessionId}
            defaultLink={rest.defaultLink}
            autoMeet={rest.autoMeet}
            onOpenChange={onOpenChange}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Decline / cancel (both take an optional reason)
// ---------------------------------------------------------------------------

type ReasonMode = 'decline' | 'cancelSession' | 'cancelRequest';

type ReasonDialogProps = DialogBaseProps & {
  mode: ReasonMode;
  sessionId: string;
  personName: string;
  when: string;
  /** Session summary line for the cancel variants (topic · duration). */
  summary: string;
};

function ReasonForm({
  mode,
  sessionId,
  personName,
  when,
  summary,
  onOpenChange,
}: Omit<ReasonDialogProps, 'open'>) {
  const t = useTranslations('bookings');
  const router = useRouter();
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const isDecline = mode === 'decline';
  const ns = isDecline ? 'decline' : 'cancel';

  async function submit() {
    setPending(true);
    setServerError(null);
    try {
      const payload = { sessionId, reason: reason.trim() || undefined };
      const result = isDecline
        ? await declineSessionRequest(payload)
        : await cancelSession(payload);
      if (!result.ok) {
        if (isStale(result.error.code)) {
          toast.error(t(`errors.${errorKey(result.error.code)}`));
          onOpenChange(false);
          router.refresh();
          return;
        }
        setServerError(t(`errors.${errorKey(result.error.code)}`));
        return;
      }
      toast.success(isDecline ? t('toast.declined') : t('toast.cancelled'));
      onOpenChange(false);
    } catch {
      setServerError(t('errors.generic'));
    } finally {
      setPending(false);
    }
  }

  const backLabel = isDecline
    ? t('decline.back')
    : mode === 'cancelRequest'
      ? t('cancel.requestBack')
      : t('cancel.back');
  const submitLabel = isDecline
    ? t('decline.submit')
    : mode === 'cancelRequest'
      ? t('cancel.requestSubmit')
      : t('cancel.submit');

  return (
    <div className="flex flex-col gap-4">
      {!isDecline ? (
        <div className="rounded-xl bg-[#242424] p-4">
          <p className="text-base text-foreground">
            {t('cancel.summary', { name: personName, when })}
          </p>
          <p className="text-tiny text-muted-foreground">{summary}</p>
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <Label htmlFor="booking-reason">{t(`${ns}.reasonLabel`)}</Label>
        <Textarea
          id="booking-reason"
          value={reason}
          maxLength={500}
          rows={3}
          placeholder={t(`${ns}.reasonPlaceholder`, { name: personName })}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>

      <ErrorLine id="booking-reason-error" message={serverError} />

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          size="lg"
          disabled={pending}
          onClick={() => void submit()}
          className="border-destructive text-destructive hover:border-destructive hover:text-destructive"
        >
          {submitLabel}
        </Button>
        <Button type="button" variant="primary" size="lg" onClick={() => onOpenChange(false)}>
          {backLabel}
        </Button>
      </DialogFooter>
    </div>
  );
}

export function ReasonDialog({ open, onOpenChange, ...rest }: ReasonDialogProps) {
  const t = useTranslations('bookings');
  const isDecline = rest.mode === 'decline';
  const title = isDecline
    ? t('decline.title')
    : rest.mode === 'cancelRequest'
      ? t('cancel.requestTitle')
      : t('cancel.title');
  const description = isDecline
    ? t('decline.description', { name: rest.personName })
    : rest.mode === 'cancelRequest'
      ? t('cancel.requestBody', { name: rest.personName })
      : t('cancel.body', { name: rest.personName });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {open ? <ReasonForm {...rest} onOpenChange={onOpenChange} /> : null}
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Join, too early
// ---------------------------------------------------------------------------

type TooEarlyDialogProps = DialogBaseProps & {
  /** Already formatted "Mon, 12 Aug at 17:00". */
  when: string;
};

/** Figma `764:10098` / mobile sheet `1079:15444`, minus the Google-Meet-specific copy. */
export function TooEarlyDialog({ open, onOpenChange, when }: TooEarlyDialogProps) {
  const t = useTranslations('bookings.tooEarly');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[540px]">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
        </DialogHeader>
        <div className="rounded-xl bg-[#242424] p-4">
          <p className="text-base text-foreground">{t('when', { when })}</p>
        </div>
        <DialogDescription className="text-base text-foreground">{t('body')}</DialogDescription>
        <DialogFooter>
          <Button type="button" variant="primary" size="lg" onClick={() => onOpenChange(false)}>
            {t('gotIt')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
