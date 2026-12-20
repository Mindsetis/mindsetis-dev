'use client';

import { useLocale, useTranslations } from 'next-intl';
import { type Ref, useRef } from 'react';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Link } from '@/i18n/navigation';

import { EYEBROW } from './DateTimeStep';
import { formatSessionTime } from './time';
import type { BookingMindsetter } from './types';

type ConfirmStepProps = {
  mindsetter: BookingMindsetter;
  startsAt: Date;
  zone: string;
  duration: number;
  topic: string;
  /** The Session Agreement checkbox — nothing is sent without it. */
  agreed: boolean;
  onAgreed: (agreed: boolean) => void;
  agreementError: boolean;
  submitting: boolean;
  /** Localized failure text, or null. */
  error: string | null;
  onSend: () => void;
  headingRef: Ref<HTMLHeadingElement>;
};

/**
 * Step 4 — "Confirm your request" for a free session (Figma `1775:37502`; mobile `1787:38263`), plus
 * the Session Agreement checkbox (client call 10.12.2026, not in Figma). The agreement opens in a new
 * tab so the filled-in request isn't lost.
 */
export function ConfirmStep({
  mindsetter,
  startsAt,
  zone,
  duration,
  topic,
  agreed,
  onAgreed,
  agreementError,
  submitting,
  error,
  onSend,
  headingRef,
}: ConfirmStepProps) {
  const t = useTranslations('booking');
  const locale = useLocale();
  const firstName = mindsetter.name.split(' ')[0] ?? mindsetter.name;
  const agreementRef = useRef<HTMLDivElement>(null);

  function send() {
    // Puts a keyboard or screen-reader user on what stopped the request.
    if (!agreed) agreementRef.current?.querySelector('button')?.focus();
    onSend();
  }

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

        <div ref={agreementRef} className="flex flex-col gap-2">
          <div className="flex items-start gap-3">
            <Checkbox
              id="booking-agreement"
              checked={agreed}
              onCheckedChange={onAgreed}
              disabled={submitting}
              aria-required="true"
              aria-invalid={agreementError ? true : undefined}
              aria-labelledby="booking-agreement-text"
              aria-describedby={agreementError ? 'booking-agreement-error' : undefined}
              className={agreementError ? 'mt-0.5 border-error' : 'mt-0.5'}
            />
            <label
              id="booking-agreement-text"
              htmlFor="booking-agreement"
              className="cursor-pointer text-base text-foreground"
            >
              {t.rich('step3.agreement', {
                link: (chunks) => (
                  <Link
                    href="/session-agreement"
                    target="_blank"
                    className="rounded-sm text-primary underline outline-none hover:text-primary-hover focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {chunks}
                  </Link>
                ),
              })}
            </label>
          </div>
          {agreementError ? (
            <p id="booking-agreement-error" role="alert" className="text-sm font-medium text-error">
              {t('step3.agreementRequired')}
            </p>
          ) : null}
        </div>

        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        <Button type="button" size="lg" className="w-full" loading={submitting} onClick={send}>
          {submitting ? t('step3.sending') : t('step3.send')}
        </Button>
      </div>
    </div>
  );
}
