'use client';

import { useLocale, useTranslations } from 'next-intl';
import { type Ref } from 'react';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

import { EYEBROW } from './DateTimeStep';
import { formatSessionTime } from './time';
import type { BookingMindsetter } from './types';

type ConfirmStepProps = {
  mindsetter: BookingMindsetter;
  startsAt: Date;
  zone: string;
  duration: number;
  topic: string;
  submitting: boolean;
  /** Localized failure text, or null. */
  error: string | null;
  onSend: () => void;
  headingRef: Ref<HTMLHeadingElement>;
};

/** Step 3 — "Confirm your request" for a free session (Figma `1775:37502`; mobile `1787:38263`). */
export function ConfirmStep({
  mindsetter,
  startsAt,
  zone,
  duration,
  topic,
  submitting,
  error,
  onSend,
  headingRef,
}: ConfirmStepProps) {
  const t = useTranslations('booking');
  const locale = useLocale();
  const firstName = mindsetter.name.split(' ')[0] ?? mindsetter.name;

  return (
    <div className="flex flex-col gap-6">
      <h1
        ref={headingRef}
        tabIndex={-1}
        className="font-display text-[32px] leading-none outline-none md:text-h3"
      >
        {t('step3.title')}
      </h1>

      <div className="flex flex-col gap-6 md:rounded-3xl md:border md:border-border md:bg-card md:p-12">
        <section className="flex flex-col gap-2" aria-labelledby="booking-summary">
          <p id="booking-summary" className={EYEBROW}>
            {t('step3.summary')}
          </p>
          <div className="flex flex-col gap-1 rounded-lg bg-card px-4 py-3 md:bg-white/[0.06]">
            <p className="text-base">{topic ? `${mindsetter.name} - ${topic}` : mindsetter.name}</p>
            <p className="text-tiny text-muted-foreground">
              {formatSessionTime(startsAt, zone, locale)}, {t('step1.minutes', { count: duration })}
              , {t('step3.free')}
            </p>
          </div>
        </section>

        <p className="rounded-lg bg-card px-4 py-3 text-tiny text-muted-foreground md:bg-white/[0.06]">
          {t('step3.note', { name: firstName })}
        </p>

        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        <Button type="button" size="lg" className="w-full" loading={submitting} onClick={onSend}>
          {submitting ? t('step3.sending') : t('step3.send')}
        </Button>
      </div>
    </div>
  );
}
