'use client';

import { useTranslations } from 'next-intl';
import { type Ref } from 'react';

import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';

import { EYEBROW } from './DateTimeStep';

type SentStepProps = {
  name: string;
  onAnother: () => void;
  headingRef: Ref<HTMLHeadingElement>;
};

/**
 * "Request sent" (Figma `1775:35551`; mobile `1787:38378`). The design promises an automatic Google
 * Meet link; there is none yet — the Mindsetter adds their own link when accepting — so the copy
 * says the email will carry "the meeting link".
 */
export function SentStep({ name, onAnother, headingRef }: SentStepProps) {
  const t = useTranslations('booking.sent');
  return (
    <section
      aria-labelledby="booking-sent-title"
      className="mx-auto flex w-full max-w-[736px] flex-col items-center gap-4 text-center md:rounded-3xl md:border md:border-border md:bg-card md:px-12 md:py-12"
    >
      <p className={`${EYEBROW} text-primary`}>{t('eyebrow')}</p>
      <h1
        id="booking-sent-title"
        ref={headingRef}
        tabIndex={-1}
        className="font-display text-[32px] leading-none outline-none md:text-h3"
      >
        {t('title')}
      </h1>
      <p className="max-w-[560px] text-tiny text-muted-foreground">
        {t('body', { name: name.split(' ')[0] ?? name })}
      </p>
      <div className="mt-2 flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
        <Button type="button" variant="outline" size="lg" onClick={onAnother}>
          {t('another')}
        </Button>
        <Button asChild size="lg">
          <Link href="/dashboard/bookings?tab=mine">{t('viewBookings')}</Link>
        </Button>
      </div>
    </section>
  );
}
