'use client';

import { ArrowLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { requestSession } from '@/app/[locale]/(app)/mindsetters/[username]/book/actions';
import { Skeleton } from '@/components/ui/skeleton';
import { useValidationMessage } from '@/components/ui/use-validation-message';
import { Link, useRouter } from '@/i18n/navigation';
import { SESSION_RULES } from '@/lib/sessions/rules';
import { listAvailableSlots, type Slot, zonedDateKey } from '@/lib/sessions/slots';
import { cn } from '@/lib/utils';
import { sessionRequestFieldsSchema } from '@/lib/validation/sessions';

import { ConfirmStep } from './ConfirmStep';
import { DateTimeStep } from './DateTimeStep';
import { DetailsStep } from './DetailsStep';
import { SentStep } from './SentStep';
import { daysFrom, detectTimeZone, todayKey, zoneChoices, zoneOptionLabel } from './time';
import { BOOKING_STEPS, type BookingMindsetter, type BusyIso } from './types';

type Step = 1 | 2 | 3 | 'sent';

const subscribeNever = () => () => {};

function groupByDay(slots: Slot[], zone: string): Map<string, Slot[]> {
  const byDay = new Map<string, Slot[]>();
  for (const slot of slots) {
    const key = zonedDateKey(slot.startsAt, zone);
    const list = byDay.get(key);
    if (list) list.push(slot);
    else byDay.set(key, [slot]);
  }
  return byDay;
}

const backLink =
  'inline-flex cursor-pointer items-center gap-2 rounded-sm text-base font-bold text-foreground outline-none transition-colors hover:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring';

/**
 * The free-session booking wizard (`docs/sessions-step1.md`): date & time → topic & request →
 * confirm → sent. Client-side because every choice reacts to the viewer's own time zone, which only
 * the browser knows. Slots come from the same `listAvailableSlots` the Server Action re-checks, so
 * what is offered here is what `requestSession` will accept (or answer with `conflict`).
 */
export function BookingFlow({
  mindsetter,
  busy,
}: {
  mindsetter: BookingMindsetter;
  busy: BusyIso[];
}) {
  const t = useTranslations('booking');
  const tValidation = useValidationMessage();
  const router = useRouter();

  // Viewer's zone: unknown during SSR (null → skeleton), the browser's own afterwards.
  const detectedZone = useSyncExternalStore(subscribeNever, detectTimeZone, () => null);
  const [zoneChoice, setZoneChoice] = useState<string | null>(null);
  const zone = zoneChoice ?? detectedZone;
  const [now] = useState(() => new Date());

  const [step, setStep] = useState<Step>(1);
  const [duration, setDuration] = useState(
    mindsetter.durations.includes(60) ? 60 : (mindsetter.durations[0] ?? 30),
  );
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  const [pickedSlot, setPickedSlot] = useState<string | null>(null);
  const [topic, setTopic] = useState('');
  const [message, setMessage] = useState('');
  const [topicError, setTopicError] = useState<string | null>(null);
  const [messageError, setMessageError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    headingRef.current?.focus();
  }, [step]);

  const slots = useMemo(() => {
    if (!zone) return null;
    const query = {
      weekly: mindsetter.weekly,
      timeZone: mindsetter.timeZone,
      durationMin: duration,
      now,
    };
    return {
      free: groupByDay(listAvailableSlots({ ...query, busy }), zone),
      all: groupByDay(listAvailableSlots({ ...query, busy: [] }), zone),
      days: daysFrom(todayKey(now, zone), SESSION_RULES.bookingWindowDays + 1),
      today: todayKey(now, zone),
    };
  }, [mindsetter, busy, duration, now, zone]);

  const zoneOptions = useMemo(
    () =>
      zone
        ? zoneChoices([zone, mindsetter.timeZone]).map((value) => ({
            value,
            label: zoneOptionLabel(value, now),
          }))
        : [],
    [zone, mindsetter.timeZone, now],
  );

  if (!zone || !slots) {
    return (
      <div className="mx-auto mt-10 flex w-full max-w-[640px] flex-col gap-6">
        <p role="status" className="sr-only">
          {t('loading')}
        </p>
        <Skeleton className="h-12 w-3/4" />
        <Skeleton className="h-[420px] w-full rounded-3xl" />
      </div>
    );
  }

  // The chosen day/slot only count while they still exist (changing duration or zone can drop them).
  const firstFreeDay = slots.days.find((key) => slots.free.has(key)) ?? null;
  const selectedDate = pickedDate && slots.free.has(pickedDate) ? pickedDate : firstFreeDay;
  const selectedSlot =
    selectedDate &&
    pickedSlot &&
    (slots.free.get(selectedDate) ?? []).some((slot) => slot.startsAt.toISOString() === pickedSlot)
      ? pickedSlot
      : null;

  function goToDetails() {
    if (!selectedSlot) return;
    setSendError(null);
    setStep(2);
  }

  function goToConfirm() {
    const parsed = sessionRequestFieldsSchema.safeParse({
      topic: topic || undefined,
      message,
    });
    const nextMessageError = parsed.success
      ? null
      : tValidation(parsed.error.issues.find((issue) => issue.path[0] === 'message')?.message);
    const nextTopicError = mindsetter.topics.length > 0 && !topic ? t('step2.topicRequired') : null;
    setMessageError(nextMessageError || null);
    setTopicError(nextTopicError);
    if (nextMessageError || nextTopicError) return;
    setSendError(null);
    setStep(3);
  }

  async function send() {
    if (!selectedSlot || submitting) return;
    setSubmitting(true);
    setSendError(null);
    try {
      const result = await requestSession({
        mindsetterUsername: mindsetter.username,
        startsAt: selectedSlot,
        durationMin: duration,
        topic: topic || undefined,
        message,
        timeZone: zone ?? undefined,
      });
      if (result.ok) {
        // No refresh here: with one open request per Mindsetter, a reload shows the "request
        // already waiting" panel — which must not replace this success screen.
        setStep('sent');
        return;
      }
      // The server's own message is English-only — show the localized text for the code.
      switch (result.error.code) {
        case 'conflict':
          setPickedSlot(null);
          setSendError(t('errors.conflict'));
          setStep(1);
          router.refresh(); // fresh busy times
          break;
        case 'rate_limited':
          setSendError(t('errors.rateLimited'));
          break;
        case 'forbidden':
          setSendError(t('errors.forbidden'));
          break;
        case 'unauthenticated':
          setSendError(t('errors.unauthenticated'));
          break;
        case 'not_found':
          setSendError(t('errors.notFound'));
          break;
        default:
          setSendError(t('errors.generic'));
      }
    } catch {
      setSendError(t('errors.generic'));
    } finally {
      setSubmitting(false);
    }
  }

  // One open request per Mindsetter (temporary rule): the next booking is with someone else.
  function bookAnother() {
    router.push('/explore?tab=mindsetters');
  }

  const stepNumber = step === 'sent' ? 0 : step;

  return (
    <div className="mx-auto w-full max-w-[1440px] px-4 pt-4 pb-20 sm:px-6 md:pb-28 lg:px-[70px] lg:pt-6">
      <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[1fr_640px_1fr] lg:items-center lg:gap-0">
        {step !== 'sent' ? (
          <div className="order-1 flex items-center gap-3 lg:order-2 lg:col-start-2 lg:row-start-1">
            <div className="flex flex-1 gap-1" aria-hidden="true">
              {Array.from({ length: BOOKING_STEPS }, (_, i) => (
                <span
                  key={i}
                  className={cn(
                    'h-1.5 flex-1 rounded-full',
                    i + 1 <= stepNumber ? 'bg-primary' : 'bg-white/15',
                  )}
                />
              ))}
            </div>
            <span aria-hidden="true" className="text-tiny font-bold text-muted-foreground">
              {t('stepCounter', { current: stepNumber, total: BOOKING_STEPS })}
            </span>
            <span className="sr-only">
              {t('stepLabel', { current: stepNumber, total: BOOKING_STEPS })}
            </span>
          </div>
        ) : null}

        <div className="order-2 lg:order-1 lg:col-start-1 lg:row-start-1">
          {step === 1 ? (
            <Link href={`/mindsetters/${mindsetter.username}`} className={backLink}>
              <ArrowLeft className="size-4" aria-hidden="true" />
              {t('backToProfile')}
            </Link>
          ) : step === 'sent' ? (
            <Link href="/explore" className={backLink}>
              <ArrowLeft className="size-4" aria-hidden="true" />
              {t('backToCatalog')}
            </Link>
          ) : (
            <button
              type="button"
              className={backLink}
              onClick={() => {
                setSendError(null);
                setStep(step === 3 ? 2 : 1);
              }}
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              {t('back')}
            </button>
          )}
        </div>
      </div>

      <div className="mx-auto mt-6 w-full max-w-[640px] lg:mt-10 lg:max-w-[640px]">
        {step === 1 ? (
          <DateTimeStep
            mindsetter={mindsetter}
            zone={zone}
            zoneOptions={zoneOptions}
            onZone={setZoneChoice}
            now={now}
            duration={duration}
            onDuration={setDuration}
            days={slots.days}
            today={slots.today}
            freeByDay={slots.free}
            allByDay={slots.all}
            selectedDate={selectedDate}
            onDate={setPickedDate}
            selectedSlot={selectedSlot}
            onSlot={setPickedSlot}
            onContinue={goToDetails}
            bookingWindowDays={SESSION_RULES.bookingWindowDays}
            notice={sendError}
            headingRef={headingRef}
          />
        ) : null}
        {step === 2 ? (
          <DetailsStep
            topics={mindsetter.topics}
            topic={topic}
            onTopic={(value) => {
              setTopic(value);
              setTopicError(null);
            }}
            message={message}
            onMessage={(value) => {
              setMessage(value);
              setMessageError(null);
            }}
            topicError={topicError}
            messageError={messageError}
            onContinue={goToConfirm}
            headingRef={headingRef}
          />
        ) : null}
        {step === 3 && selectedSlot ? (
          <ConfirmStep
            mindsetter={mindsetter}
            startsAt={new Date(selectedSlot)}
            zone={zone}
            duration={duration}
            topic={topic}
            submitting={submitting}
            error={sendError}
            onSend={send}
            headingRef={headingRef}
          />
        ) : null}
      </div>
      {step === 'sent' ? (
        <div className="mt-6 lg:mt-10">
          <SentStep name={mindsetter.name} onAnother={bookAnother} headingRef={headingRef} />
        </div>
      ) : null}
    </div>
  );
}
