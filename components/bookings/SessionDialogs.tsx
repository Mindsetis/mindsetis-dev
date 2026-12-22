'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { ChevronDown } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import type { z } from 'zod';

import {
  getRescheduleOptions,
  proposeNewTime,
  reportSessionProblem,
  respondToProposal,
  submitSessionReview,
} from '@/app/[locale]/(app)/dashboard/bookings/actions';
import { formatClock, formatDayShort, gmtOffsetLabel } from '@/components/booking/time';
import { useViewerTimeZone } from '@/components/bookings/booking-time';
import {
  type DialogBaseProps,
  errorKey,
  ErrorLine,
  isStale,
  SHEET_CLASS,
} from '@/components/bookings/BookingDialogs';
import { StarInput } from '@/components/bookings/StarRating';
import { AccountAvatar } from '@/components/layout/AccountAvatar';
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
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/sonner';
import { Textarea } from '@/components/ui/textarea';
import { useValidationMessage } from '@/components/ui/use-validation-message';
import { useRouter } from '@/i18n/navigation';
import { SESSION_REPORT_REASONS, SESSION_RULES } from '@/lib/sessions/rules';
import { listAvailableSlots, type Slot, zonedDateKey } from '@/lib/sessions/slots';
import { cn } from '@/lib/utils';
import {
  acceptSessionSchema,
  reportSessionSchema,
  reviewSessionSchema,
} from '@/lib/validation/sessions';

/**
 * Step-2 dialogs of the cabinet Bookings screen (`docs/sessions-step2.md`): Change the time /
 * Suggest another time (Figma `989:13861`, sheet `1079:15699`), answering a proposed time (not in
 * the design), Leave a review (`773:10434`, `1079:15529`) and Report a problem (`1775:38471`,
 * `1790:40177`). Below `sm` every one of them is a bottom sheet (`SHEET_CLASS`).
 *
 * Failures: `conflict` / `not_found` → localized toast, close, refresh the list; a field error is
 * shown on its field; anything else stays inline in the dialog.
 */

const EYEBROW = 'text-[11px] font-bold tracking-[0.3em] text-muted-foreground uppercase';

/** A server failure that isn't a field error: stale → toast + close + refresh, else inline. */
function useFailureHandler(onOpenChange: (open: boolean) => void) {
  const t = useTranslations('bookings');
  const router = useRouter();
  const [serverError, setServerError] = useState<string | null>(null);
  function fail(code: Parameters<typeof isStale>[0]) {
    const message = t(`errors.${errorKey(code)}`);
    if (isStale(code)) {
      toast.error(message);
      onOpenChange(false);
      router.refresh();
      return;
    }
    setServerError(message);
  }
  return { serverError, setServerError, fail };
}

// ---------------------------------------------------------------------------
// Change the time / Suggest another time
// ---------------------------------------------------------------------------

type RescheduleOptions = {
  weekly: Parameters<typeof listAvailableSlots>[0]['weekly'];
  timeZone: string;
  busy: { startsAt: string; endsAt: string }[];
  durationMin: number;
  currentStartsAt: string;
  currentEndsAt: string;
  needsMeetingLink: boolean;
  defaultMeetingUrl: string;
};

const linkFieldsSchema = acceptSessionSchema.pick({ meetingUrl: true });
type LinkFields = z.input<typeof linkFieldsSchema>;

function SelectField({
  id,
  label,
  value,
  onChange,
  disabled,
  children,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <Label htmlFor={id}>
        {label} <span className="text-primary">*</span>
      </Label>
      <div className="relative">
        <select
          id={id}
          value={value}
          disabled={disabled}
          aria-required="true"
          onChange={(event) => onChange(event.target.value)}
          className="h-14 w-full cursor-pointer appearance-none rounded-lg border border-input bg-transparent py-4 pr-11 pl-4 text-base text-foreground outline-none transition-colors focus-visible:border-input-focus disabled:cursor-not-allowed disabled:opacity-60"
        >
          {children}
        </select>
        <ChevronDown
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-4 size-4 -translate-y-1/2 text-muted-foreground"
        />
      </div>
    </div>
  );
}

type ChangeTimeDialogProps = DialogBaseProps & {
  sessionId: string;
  personName: string;
  /** "Topic · 60 min" under the title. */
  summary: string;
  /** `suggest` = the Mindsetter answers a request with another time (needs a meeting link). */
  mode: 'change' | 'suggest';
  asMindsetter: boolean;
  /** The booker's zone (known to the Mindsetter), to say what time they will see. */
  bookerTimeZone: string | null;
  /** "Cancel the session" / "Decline the request": closes this dialog and opens that one. */
  onLeave: () => void;
};

function ChangeTimeForm({
  options,
  sessionId,
  personName,
  mode,
  asMindsetter,
  bookerTimeZone,
  onOpenChange,
  onLeave,
}: Omit<ChangeTimeDialogProps, 'open' | 'summary'> & { options: RescheduleOptions }) {
  const t = useTranslations('bookings');
  const tValidation = useValidationMessage();
  const locale = useLocale();
  const zone = useViewerTimeZone();
  const uid = useId();
  const { serverError, setServerError, fail } = useFailureHandler(onOpenChange);
  const [saveAsDefault, setSaveAsDefault] = useState(false);
  const needsLink = options.needsMeetingLink;

  const days = useMemo(() => {
    const currentMs = new Date(options.currentStartsAt).getTime();
    const slots = listAvailableSlots({
      weekly: options.weekly,
      timeZone: options.timeZone,
      durationMin: options.durationMin,
      busy: options.busy,
      now: new Date(),
    }).filter((slot) => slot.startsAt.getTime() !== currentMs);
    const byDay = new Map<string, Slot[]>();
    for (const slot of slots) {
      const key = zonedDateKey(slot.startsAt, zone);
      const list = byDay.get(key) ?? [];
      list.push(slot);
      byDay.set(key, list);
    }
    return byDay;
  }, [options, zone]);

  const dayKeys = [...days.keys()];
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const [pickedSlot, setPickedSlot] = useState('');
  const day = pickedDay && days.has(pickedDay) ? pickedDay : (dayKeys[0] ?? '');
  const daySlots = days.get(day) ?? [];
  const slot = daySlots.find((s) => s.startsAt.toISOString() === pickedSlot) ?? null;

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LinkFields>({
    resolver: needsLink ? zodResolver(linkFieldsSchema) : undefined,
    defaultValues: { meetingUrl: options.defaultMeetingUrl },
  });

  const onSubmit = handleSubmit(async ({ meetingUrl }) => {
    if (!slot) return;
    setServerError(null);
    try {
      const result = await proposeNewTime({
        sessionId,
        startsAt: slot.startsAt.toISOString(),
        meetingUrl: needsLink ? meetingUrl : undefined,
        saveAsDefault: needsLink ? saveAsDefault : false,
      });
      if (!result.ok) {
        const fieldMessage = result.error.fieldErrors?.meetingUrl?.[0];
        if (result.error.code === 'validation_error' && fieldMessage) {
          setError('meetingUrl', { message: fieldMessage });
          return;
        }
        fail(result.error.code);
        return;
      }
      toast.success(t('toast.proposed', { name: personName }));
      onOpenChange(false);
    } catch {
      setServerError(t('errors.generic'));
    }
  });

  const linkError = errors.meetingUrl?.message ? tValidation(errors.meetingUrl.message) : null;
  const otherZone = asMindsetter ? bookerTimeZone : options.timeZone;
  const showOtherTime = Boolean(slot && otherZone && otherZone !== zone);
  const zoneName = zone.replace(/_/g, ' ');
  const currentStart = new Date(options.currentStartsAt);
  const currentEnd = new Date(options.currentEndsAt);
  const currentLabel = `${formatDayShort(zonedDateKey(currentStart, zone), locale)} · ${formatClock(currentStart, zone)} – ${formatClock(currentEnd, zone)}`;

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      <div className="flex flex-col gap-1 rounded-xl bg-[#242424] p-4">
        <p className={EYEBROW}>
          {mode === 'suggest' ? t('change.requestedTime') : t('change.currently')}
        </p>
        <p className="text-base text-foreground">{currentLabel}</p>
      </div>

      {dayKeys.length === 0 ? (
        <p role="status" className="rounded-lg bg-white/[0.06] p-4 text-tiny text-muted-foreground">
          {t('change.noSlots', { days: SESSION_RULES.bookingWindowDays })}
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          <p className={EYEBROW}>
            {mode === 'suggest' ? t('change.suggestTo') : t('change.moveTo')}
          </p>
          <div className="flex flex-col gap-3 sm:flex-row">
            <SelectField
              id={`${uid}-day`}
              label={t('change.newDate')}
              value={day}
              onChange={(value) => {
                setPickedDay(value);
                setPickedSlot('');
              }}
            >
              {dayKeys.map((key) => (
                <option key={key} value={key} className="bg-popover">
                  {formatDayShort(key, locale)}
                </option>
              ))}
            </SelectField>
            <SelectField
              id={`${uid}-time`}
              label={t('change.newTime')}
              value={pickedSlot}
              onChange={setPickedSlot}
            >
              <option value="" disabled className="bg-popover">
                {t('change.chooseTime')}
              </option>
              {daySlots.map((s) => (
                <option
                  key={s.startsAt.toISOString()}
                  value={s.startsAt.toISOString()}
                  className="bg-popover"
                >
                  {formatClock(s.startsAt, zone)} – {formatClock(s.endsAt, zone)}
                </option>
              ))}
            </SelectField>
          </div>
          <p className="text-tiny text-muted-foreground">
            {t('change.zoneHint', { zone: zoneName, offset: gmtOffsetLabel(zone, new Date()) })}
          </p>
        </div>
      )}

      {needsLink ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${uid}-link`}>
              {t('accept.linkLabel')} <span className="text-primary">*</span>
            </Label>
            <Input
              id={`${uid}-link`}
              type="url"
              inputMode="url"
              autoComplete="off"
              placeholder={t('accept.linkPlaceholder')}
              aria-required="true"
              aria-invalid={!!linkError}
              aria-describedby={`${uid}-link-hint${linkError ? ` ${uid}-link-error` : ''}`}
              {...register('meetingUrl')}
            />
            <p id={`${uid}-link-hint`} className="text-tiny text-muted-foreground">
              {t('accept.linkHint')}
            </p>
            <ErrorLine id={`${uid}-link-error`} message={linkError} />
          </div>
          <div className="flex items-center gap-3">
            <Checkbox
              id={`${uid}-default`}
              checked={saveAsDefault}
              onCheckedChange={setSaveAsDefault}
            />
            <label htmlFor={`${uid}-default`} className="cursor-pointer text-base text-foreground">
              {t('accept.saveAsDefault')}
            </label>
          </div>
        </div>
      ) : null}

      <p className="text-tiny text-muted-foreground">
        {t('change.noteAvailability')}{' '}
        {showOtherTime && slot && otherZone
          ? t('change.noteTheirTime', {
              name: personName,
              time: formatClock(slot.startsAt, otherZone),
              zone: otherZone.replace(/_/g, ' '),
            })
          : null}{' '}
        {t(mode === 'suggest' ? 'change.noteConfirmRequest' : 'change.noteConfirm', {
          name: personName,
        })}
      </p>

      {/* Desktop: the dashed "Not looking for another time?" box; phones get a button below. */}
      <div className="hidden items-center justify-between gap-3 rounded-lg border border-dashed border-border px-4 py-3 sm:flex">
        <p className="text-base text-muted-foreground">{t('change.notLooking')}</p>
        <button
          type="button"
          onClick={onLeave}
          className="cursor-pointer rounded-sm text-base font-bold text-destructive outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          {mode === 'suggest' ? t('change.declineInstead') : t('change.cancelInstead')}
        </button>
      </div>

      <ErrorLine id={`${uid}-error`} message={serverError} />

      <DialogFooter>
        <Button type="button" variant="outline" size="lg" onClick={() => onOpenChange(false)}>
          {mode === 'suggest' ? t('change.back') : t('change.keep')}
        </Button>
        <Button type="submit" variant="primary" size="lg" disabled={isSubmitting || !slot}>
          {mode === 'suggest' ? t('change.sendSuggestion') : t('change.send')}
        </Button>
      </DialogFooter>

      <Button
        type="button"
        variant="outline"
        size="lg"
        onClick={onLeave}
        className="border-destructive text-destructive hover:border-destructive hover:text-destructive sm:hidden"
      >
        {mode === 'suggest' ? t('change.declineInstead') : t('change.cancelInstead')}
      </Button>
    </form>
  );
}

type LoadState =
  { status: 'loading' } | { status: 'error' } | { status: 'ready'; options: RescheduleOptions };

function ChangeTimeBody(props: Omit<ChangeTimeDialogProps, 'open' | 'summary'>) {
  const t = useTranslations('bookings');
  const router = useRouter();
  const { sessionId, onOpenChange } = props;
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const closeRef = useRef(onOpenChange);
  useEffect(() => {
    closeRef.current = onOpenChange;
  });

  useEffect(() => {
    let cancelled = false;
    getRescheduleOptions({ sessionId })
      .then((result) => {
        if (cancelled) return;
        if (result.ok) {
          setState({ status: 'ready', options: result.data as RescheduleOptions });
          return;
        }
        if (isStale(result.error.code)) {
          toast.error(t(`errors.${errorKey(result.error.code)}`));
          closeRef.current(false);
          router.refresh();
          return;
        }
        setState({ status: 'error' });
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'error' });
      });
    return () => {
      cancelled = true;
    };
    // `t` and `router` are stable enough; reloading on them would refetch for nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, attempt]);

  if (state.status === 'loading') {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <p role="status" className="sr-only">
          {t('change.loading')}
        </p>
        <Skeleton className="h-[72px] w-full rounded-xl" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <div className="flex flex-col gap-4">
        <ErrorLine id="booking-change-load-error" message={t('errors.generic')} />
        <DialogFooter>
          <Button type="button" variant="outline" size="lg" onClick={() => onOpenChange(false)}>
            {t('change.back')}
          </Button>
          <Button
            type="button"
            variant="primary"
            size="lg"
            onClick={() => {
              setState({ status: 'loading' });
              setAttempt((n) => n + 1);
            }}
          >
            {t('change.retry')}
          </Button>
        </DialogFooter>
      </div>
    );
  }
  return <ChangeTimeForm {...props} options={state.options} />;
}

export function ChangeTimeDialog({ open, onOpenChange, summary, ...rest }: ChangeTimeDialogProps) {
  const t = useTranslations('bookings');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn('max-w-[560px]', SHEET_CLASS)}>
        <DialogHeader>
          <DialogTitle>
            {rest.mode === 'suggest' ? t('change.suggestTitle') : t('change.title')}
          </DialogTitle>
          <DialogDescription>
            {t('change.description', { name: rest.personName, summary })}
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open: fresh options (and a fresh clock) every time. */}
        {open ? <ChangeTimeBody {...rest} onOpenChange={onOpenChange} /> : null}
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Answering a proposed time (not in the design)
// ---------------------------------------------------------------------------

type ProposalDialogProps = DialogBaseProps & {
  proposalId: string;
  accept: boolean;
  personName: string;
  /** Already formatted "Fri, 15 Aug · 11:00 GMT+2". */
  newWhen: string;
  currentWhen: string;
  /** The session is still a request (the Mindsetter's alternative to the asked-for time). */
  isRequest: boolean;
};

function ProposalForm({
  proposalId,
  accept,
  newWhen,
  currentWhen,
  isRequest,
  onOpenChange,
}: Omit<ProposalDialogProps, 'open'>) {
  const t = useTranslations('bookings');
  const { serverError, setServerError, fail } = useFailureHandler(onOpenChange);
  const [pending, setPending] = useState(false);

  async function submit() {
    setPending(true);
    setServerError(null);
    try {
      const result = await respondToProposal({ proposalId, accept });
      if (!result.ok) {
        fail(result.error.code);
        return;
      }
      toast.success(
        accept
          ? t('toast.timeAccepted')
          : isRequest
            ? t('toast.requestClosed')
            : t('toast.timeDeclined'),
      );
      onOpenChange(false);
    } catch {
      setServerError(t('errors.generic'));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1 rounded-xl bg-[#242424] p-4">
        <p className={EYEBROW}>{t('proposal.newTime')}</p>
        <p className="text-base text-foreground">{newWhen}</p>
        <p className="text-tiny text-muted-foreground">
          {t('proposal.now', { when: currentWhen })}
        </p>
      </div>
      <ErrorLine id="booking-proposal-error" message={serverError} />
      <DialogFooter>
        {accept ? (
          <>
            <Button type="button" variant="outline" size="lg" onClick={() => onOpenChange(false)}>
              {t('proposal.back')}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="lg"
              disabled={pending}
              onClick={() => void submit()}
            >
              {t('proposal.accept')}
            </Button>
          </>
        ) : (
          <>
            <Button
              type="button"
              variant="outline"
              size="lg"
              disabled={pending}
              onClick={() => void submit()}
              className="border-destructive text-destructive hover:border-destructive hover:text-destructive"
            >
              {isRequest ? t('proposal.declineRequest') : t('proposal.declineSubmit')}
            </Button>
            <Button type="button" variant="primary" size="lg" onClick={() => onOpenChange(false)}>
              {t('proposal.back')}
            </Button>
          </>
        )}
      </DialogFooter>
    </div>
  );
}

export function ProposalDialog({ open, onOpenChange, ...rest }: ProposalDialogProps) {
  const t = useTranslations('bookings');
  const title = rest.accept ? t('proposal.acceptTitle') : t('proposal.declineTitle');
  const body = rest.accept
    ? rest.isRequest
      ? t('proposal.acceptBodyRequest', { name: rest.personName })
      : t('proposal.acceptBody', { name: rest.personName })
    : rest.isRequest
      ? t('proposal.declineBodyRequest', { name: rest.personName })
      : t('proposal.declineBody', { name: rest.personName });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn('max-w-[480px]', SHEET_CLASS)}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{body}</DialogDescription>
        </DialogHeader>
        {open ? <ProposalForm {...rest} onOpenChange={onOpenChange} /> : null}
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Leave a review
// ---------------------------------------------------------------------------

const reviewFieldsSchema = reviewSessionSchema.pick({ rating: true, body: true });
type ReviewFields = z.input<typeof reviewFieldsSchema>;

type SessionDialogBase = DialogBaseProps & {
  sessionId: string;
  personName: string;
  avatarUrl: string | null;
  /** "Positioning (30 min, 30 Jul)". */
  summary: string;
};

function ReviewForm({
  sessionId,
  onOpenChange,
}: Pick<SessionDialogBase, 'sessionId' | 'onOpenChange'>) {
  const t = useTranslations('bookings');
  const tValidation = useValidationMessage();
  const uid = useId();
  const { serverError, setServerError, fail } = useFailureHandler(onOpenChange);

  const {
    control,
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ReviewFields>({
    resolver: zodResolver(reviewFieldsSchema),
    defaultValues: { rating: 0, body: '' },
  });

  const onSubmit = handleSubmit(async ({ rating, body }) => {
    setServerError(null);
    try {
      const result = await submitSessionReview({
        sessionId,
        rating,
        body: body?.trim() || undefined,
      });
      if (!result.ok) {
        const fieldErrors = result.error.fieldErrors;
        if (result.error.code === 'validation_error' && fieldErrors?.rating?.[0]) {
          setError('rating', { message: fieldErrors.rating[0] });
          return;
        }
        if (result.error.code === 'validation_error' && fieldErrors?.body?.[0]) {
          setError('body', { message: fieldErrors.body[0] });
          return;
        }
        fail(result.error.code);
        return;
      }
      toast.success(t('toast.reviewed'));
      onOpenChange(false);
    } catch {
      setServerError(t('errors.generic'));
    }
  });

  const ratingError = errors.rating?.message ? tValidation(errors.rating.message) : null;
  const bodyError = errors.body?.message ? tValidation(errors.body.message) : null;

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <p id={`${uid}-rating`} className={EYEBROW}>
          {t('review.rating')} <span className="text-primary">*</span>
        </p>
        <Controller
          control={control}
          name="rating"
          render={({ field }) => (
            <StarInput
              value={field.value ?? 0}
              onChange={field.onChange}
              labelledBy={`${uid}-rating`}
              invalid={!!ratingError}
              describedBy={ratingError ? `${uid}-rating-error` : undefined}
            />
          )}
        />
        <ErrorLine id={`${uid}-rating-error`} message={ratingError} />
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor={`${uid}-body`}>{t('review.bodyLabel')}</Label>
        <Textarea
          id={`${uid}-body`}
          rows={4}
          maxLength={SESSION_RULES.maxReviewLength}
          placeholder={t('review.bodyPlaceholder')}
          aria-invalid={!!bodyError}
          aria-describedby={bodyError ? `${uid}-body-error` : undefined}
          {...register('body')}
        />
        <ErrorLine id={`${uid}-body-error`} message={bodyError} />
      </div>

      <p className="text-tiny text-muted-foreground">{t('review.note')}</p>
      <ErrorLine id={`${uid}-error`} message={serverError} />

      <DialogFooter>
        <Button type="button" variant="outline" size="lg" onClick={() => onOpenChange(false)}>
          {t('review.notNow')}
        </Button>
        <Button type="submit" variant="primary" size="lg" disabled={isSubmitting}>
          {t('review.submit')}
        </Button>
      </DialogFooter>
    </form>
  );
}

function PersonHeader({
  title,
  description,
  avatarUrl,
  personName,
}: {
  title: string;
  description: string;
  avatarUrl: string | null;
  personName: string;
}) {
  return (
    <div className="flex items-center gap-4 pr-10">
      <AccountAvatar avatarUrl={avatarUrl} displayName={personName} className="size-12 shrink-0" />
      <DialogHeader className="pr-0">
        <DialogTitle className="text-[24px]">{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
    </div>
  );
}

export function ReviewDialog({ open, onOpenChange, ...rest }: SessionDialogBase) {
  const t = useTranslations('bookings');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn('max-w-[560px]', SHEET_CLASS)}>
        <PersonHeader
          title={t('review.title', { name: rest.personName })}
          description={rest.summary}
          avatarUrl={rest.avatarUrl}
          personName={rest.personName}
        />
        {open ? <ReviewForm sessionId={rest.sessionId} onOpenChange={onOpenChange} /> : null}
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Report a problem
// ---------------------------------------------------------------------------

type ReportFields = z.input<typeof reportSessionSchema>;

function ReportForm({
  sessionId,
  personName,
  onOpenChange,
}: Pick<SessionDialogBase, 'sessionId' | 'personName' | 'onOpenChange'>) {
  const t = useTranslations('bookings');
  const tValidation = useValidationMessage();
  const uid = useId();
  const { serverError, setServerError, fail } = useFailureHandler(onOpenChange);

  const {
    control,
    register,
    handleSubmit,
    setError,

    formState: { errors, isSubmitting },
  } = useForm<ReportFields>({
    resolver: zodResolver(reportSessionSchema),
    defaultValues: { sessionId, reason: undefined, details: '' },
  });
  const reason = useWatch({ control, name: 'reason' });

  const onSubmit = handleSubmit(async ({ reason: picked, details }) => {
    setServerError(null);
    try {
      const result = await reportSessionProblem({
        sessionId,
        reason: picked,
        details: details?.trim() || undefined,
      });
      if (!result.ok) {
        const detailsError = result.error.fieldErrors?.details?.[0];
        if (result.error.code === 'validation_error' && detailsError) {
          setError('details', { message: detailsError });
          return;
        }
        fail(result.error.code);
        return;
      }
      toast.success(t('toast.reported'));
      onOpenChange(false);
    } catch {
      setServerError(t('errors.generic'));
    }
  });

  const reasonError = errors.reason ? t('report.reasonRequired') : null;
  const detailsError = errors.details?.message ? tValidation(errors.details.message) : null;

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <fieldset
        className="flex min-w-0 flex-col gap-3"
        aria-required="true"
        aria-invalid={reasonError ? true : undefined}
        aria-describedby={reasonError ? `${uid}-reason-error` : undefined}
      >
        <legend className={cn(EYEBROW, 'mb-3')}>
          {t('report.what')} <span className="text-primary">*</span>
        </legend>
        <Controller
          control={control}
          name="reason"
          render={({ field }) => (
            <div className="flex flex-wrap gap-2">
              {SESSION_REPORT_REASONS.map((value) => (
                <label
                  key={value}
                  className={cn(
                    'relative inline-flex min-h-11 cursor-pointer items-center rounded-lg border px-4 py-2 text-base transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                    field.value === value
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border text-foreground hover:border-foreground',
                  )}
                >
                  <input
                    type="radio"
                    name={`${uid}-reason`}
                    value={value}
                    checked={field.value === value}
                    onChange={() => field.onChange(value)}
                    className="sr-only"
                  />
                  {t(`report.reasons.${value}`, { name: personName })}
                </label>
              ))}
            </div>
          )}
        />
        <ErrorLine id={`${uid}-reason-error`} message={reasonError} />
      </fieldset>

      <div className="flex flex-col gap-2">
        <Label htmlFor={`${uid}-details`}>
          {t('report.detailsLabel')}
          {reason === 'other' ? <span className="text-primary"> *</span> : null}
        </Label>
        <Textarea
          id={`${uid}-details`}
          rows={4}
          maxLength={SESSION_RULES.maxReportLength}
          placeholder={t('report.detailsPlaceholder')}
          aria-required={reason === 'other' || undefined}
          aria-invalid={!!detailsError}
          aria-describedby={detailsError ? `${uid}-details-error` : undefined}
          {...register('details')}
        />
        <ErrorLine id={`${uid}-details-error`} message={detailsError} />
      </div>

      <p className="text-tiny text-muted-foreground">{t('report.note')}</p>
      <ErrorLine id={`${uid}-error`} message={serverError} />

      <DialogFooter>
        <Button type="button" variant="outline" size="lg" onClick={() => onOpenChange(false)}>
          {t('report.back')}
        </Button>
        <Button type="submit" variant="primary" size="lg" disabled={isSubmitting}>
          {t('report.submit')}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function ReportDialog({ open, onOpenChange, ...rest }: SessionDialogBase) {
  const t = useTranslations('bookings');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn('max-w-[560px]', SHEET_CLASS)}>
        <PersonHeader
          title={t('report.title')}
          description={`${rest.personName} · ${rest.summary}`}
          avatarUrl={rest.avatarUrl}
          personName={rest.personName}
        />
        {open ? (
          <ReportForm
            sessionId={rest.sessionId}
            personName={rest.personName}
            onOpenChange={onOpenChange}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
