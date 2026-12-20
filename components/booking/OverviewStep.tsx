'use client';

import { useLocale, useTranslations } from 'next-intl';
import { type Ref } from 'react';

import { Button } from '@/components/ui/button';
import { formatSessionPrice } from '@/lib/sessions/prices';
import { cn } from '@/lib/utils';
import type { SessionDuration } from '@/lib/validation/mindsetter';

import { EYEBROW } from './DateTimeStep';
import type { BookingMindsetter } from './types';
import { WhoCard } from './WhoCard';

type OverviewStepProps = {
  mindsetter: BookingMindsetter;
  duration: SessionDuration;
  onDuration: (minutes: SessionDuration) => void;
  onContinue: () => void;
  headingRef: Ref<HTMLHeadingElement>;
};

/**
 * Step 1 — what the session is about, before any date (client call 10.12.2026; no Figma frame,
 * built in the style of the other steps): the Mindsetter's own description, their topics, and the
 * session lengths with the usual price. The price is display only — every session is free for now —
 * so it is struck through next to "Free now". The length chosen here carries over to the next step,
 * where it can still be changed.
 */
export function OverviewStep({
  mindsetter,
  duration,
  onDuration,
  onContinue,
  headingRef,
}: OverviewStepProps) {
  const t = useTranslations('booking.overview');
  const tBooking = useTranslations('booking');
  const locale = useLocale();

  return (
    <div className="flex flex-col gap-6">
      <h1
        ref={headingRef}
        tabIndex={-1}
        className="font-display text-[32px] leading-none outline-none md:text-h3"
      >
        {t('title')}
      </h1>

      <div className="flex flex-col gap-6 md:rounded-3xl md:border md:border-border md:bg-card md:p-12">
        <WhoCard mindsetter={mindsetter} />

        {mindsetter.description ? (
          <section className="flex flex-col gap-2" aria-labelledby="booking-about">
            <h2 id="booking-about" className={EYEBROW}>
              {t('about')}
            </h2>
            {/* Plain text with the author's own line breaks. */}
            <p className="text-base break-words whitespace-pre-line">{mindsetter.description}</p>
          </section>
        ) : null}

        {mindsetter.topics.length > 0 ? (
          <section className="flex flex-col gap-3" aria-labelledby="booking-topics">
            <h2 id="booking-topics" className={EYEBROW}>
              {t('topics')}
            </h2>
            <ul className="flex flex-wrap gap-2">
              {mindsetter.topics.map((topic) => (
                <li
                  key={topic}
                  className="max-w-full rounded-lg bg-white/[0.06] px-3 py-2 text-tiny break-words text-foreground"
                >
                  {topic}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="flex flex-col gap-3" aria-labelledby="booking-prices">
          <h2 id="booking-prices" className={EYEBROW}>
            {t('durationAndPrice')}
          </h2>
          <div role="group" aria-labelledby="booking-prices" className="flex flex-col gap-2">
            {mindsetter.durations.map((minutes) => {
              const selected = minutes === duration;
              const cents = mindsetter.prices[minutes];
              return (
                <button
                  key={minutes}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onDuration(minutes)}
                  className={cn(
                    'flex min-h-14 w-full cursor-pointer items-center justify-between gap-3 rounded-lg border px-4 py-3 text-left text-base font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                    selected
                      ? 'border-primary bg-primary/10 text-foreground'
                      : 'border-border text-foreground hover:border-foreground',
                  )}
                >
                  <span>{tBooking('step1.minutes', { count: minutes })}</span>
                  <span className="flex items-baseline gap-3">
                    {cents !== undefined ? (
                      <>
                        <span className="sr-only">{t('usualPrice')}</span>
                        <s className="font-normal text-muted-foreground">
                          {formatSessionPrice(cents, locale)}
                        </s>
                      </>
                    ) : null}
                    <span className="font-bold text-primary">{t('freeNow')}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <p className="text-tiny text-muted-foreground">{t('freeNote')}</p>
        </section>

        <Button
          type="button"
          variant="primaryOutline"
          size="lg"
          className="w-full"
          onClick={onContinue}
        >
          {t('continue')}
        </Button>
      </div>
    </div>
  );
}
