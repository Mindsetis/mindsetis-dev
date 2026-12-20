import { getTranslations, setRequestLocale } from 'next-intl/server';

import { BookingFlow } from '@/components/booking/BookingFlow';
import { BookingGate } from '@/components/booking/BookingGate';
import { redirect } from '@/i18n/navigation';
import {
  getBookingEligibility,
  hasOpenRequestTo,
  loadBookableMindsetter,
  loadBusyRanges,
} from '@/lib/sessions/server';

type BookPageProps = {
  params: Promise<{ locale: string; username: string }>;
};

// Per-viewer (cookies) and per-moment (busy times) — never cached.
export const dynamic = 'force-dynamic';

// Same address the footer's "Contact Us" opens.
const SUPPORT_MAILTO = 'mailto:support@mindsetis.com';

export async function generateMetadata({ params }: BookPageProps) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'booking' });
  return { title: t('metaTitle') };
}

/**
 * Free 1:1 session booking (`docs/sessions-step1.md`; Figma "Book a Session — Pages v7"
 * `1775:35378`). Gatekeeping happens here, on the server, before any slot is computed:
 *   - guest → login with a return to this page;
 *   - the Mindsetter themself → their own page;
 *   - unfinished profile / restricted account → a friendly stop (the Server Action re-checks);
 *   - Mindsetter not taking free requests (paid, bookings off, no hours) or no such Mindsetter →
 *     a "not taking requests" panel.
 * The client gets the Mindsetter's public booking settings and the taken times as ISO strings —
 * nothing private (no ids, no who/why of the busy times).
 */
export default async function BookPage({ params }: BookPageProps) {
  const { locale, username } = await params;
  setRequestLocale(locale);

  const eligibility = await getBookingEligibility();
  if (eligibility.status === 'signin') {
    redirect({
      href: { pathname: '/login', query: { redirectTo: `/mindsetters/${username}/book` } },
      locale,
    });
  }

  const mindsetter = await loadBookableMindsetter(username);
  if (mindsetter && 'userId' in eligibility && mindsetter.id === eligibility.userId) {
    redirect({ href: `/mindsetters/${mindsetter.username}`, locale });
  }

  if (eligibility.status === 'profile') return <BookingGate kind="profile" href="/continue" />;
  if (eligibility.status === 'restricted') {
    return <BookingGate kind="restricted" href={SUPPORT_MAILTO} />;
  }
  if (!mindsetter || eligibility.status !== 'ok') {
    return (
      <BookingGate
        kind="unavailable"
        href={/^[a-z0-9_]+$/i.test(username) ? `/mindsetters/${username}` : '/explore'}
      />
    );
  }

  // One open request per Mindsetter: explain it up front instead of failing on "Send".
  if (await hasOpenRequestTo(mindsetter.id, eligibility.userId)) {
    return <BookingGate kind="pending" href="/dashboard/bookings?tab=mine" />;
  }

  const busy = (await loadBusyRanges(mindsetter.id, eligibility.userId)).map((range) => ({
    startsAt: new Date(range.startsAt).toISOString(),
    endsAt: new Date(range.endsAt).toISOString(),
  }));

  return (
    <BookingFlow
      mindsetter={{
        username: mindsetter.username,
        name: mindsetter.name,
        avatarUrl: mindsetter.avatarUrl,
        timeZone: mindsetter.timeZone,
        description: mindsetter.description,
        durations: mindsetter.durations,
        prices: mindsetter.prices,
        topics: mindsetter.topics,
        weekly: mindsetter.weekly,
      }}
      busy={busy}
    />
  );
}
