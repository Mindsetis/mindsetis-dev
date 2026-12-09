import { getTranslations } from 'next-intl/server';

import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';

type BookingGateProps = {
  kind: 'profile' | 'restricted' | 'unavailable' | 'pending';
  /** Where the secondary/primary action goes (locale-less path, or a mailto: link). */
  href: string;
};

/**
 * A friendly stop in place of the booking wizard: the visitor can't book yet (profile unfinished,
 * account restricted) or this Mindsetter isn't taking free requests right now. Centered card in the
 * same visual language as the "Request sent" panel.
 */
export async function BookingGate({ kind, href }: BookingGateProps) {
  const t = await getTranslations('booking.gate');
  const ctaKey = `${kind}Cta` as const;

  return (
    <div className="mx-auto w-full max-w-[1440px] px-4 pt-10 pb-20 sm:px-6 md:pb-28 lg:px-[70px] lg:pt-16">
      <section
        aria-labelledby="booking-gate-title"
        className="mx-auto flex w-full max-w-[736px] flex-col items-center gap-4 text-center md:rounded-3xl md:border md:border-border md:bg-card md:px-12 md:py-12"
      >
        <h1 id="booking-gate-title" className="font-display text-[32px] leading-none md:text-h3">
          {t(`${kind}Title`)}
        </h1>
        <p className="max-w-[560px] text-tiny text-muted-foreground">{t(`${kind}Body`)}</p>
        <Button asChild size="lg" className="mt-2 w-full sm:w-auto">
          {href.startsWith('mailto:') ? (
            <a href={href}>{t(ctaKey)}</a>
          ) : (
            <Link href={href}>{t(ctaKey)}</Link>
          )}
        </Button>
      </section>
    </div>
  );
}
