import { CalendarDays } from 'lucide-react';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import type { ReactNode } from 'react';

import { BookingRow, type RowAutoAction } from '@/components/bookings/BookingRow';
import { Link } from '@/i18n/navigation';
import { pageTitle } from '@/i18n/page-metadata';
import { getCurrentUser } from '@/lib/auth/guards';
import { isAutoMeetEnabled } from '@/lib/google/meet';
import { loadCabinetProfile } from '@/lib/profile/cabinet';
import { type BookingItem, loadBookingsOverview, loadMeetingLink } from '@/lib/sessions/queries';
import { cn } from '@/lib/utils';

type BookingsPageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    tab?: string | string[];
    session?: string | string[];
    do?: string | string[];
  }>;
};

type TabKey = 'requests' | 'with-me' | 'mine';

export async function generateMetadata({ params }: BookingsPageProps) {
  const { locale } = await params;
  return pageTitle(locale, 'bookings');
}

function SectionLabel({ children, count }: { children: ReactNode; count?: number }) {
  return (
    <h3 className="flex items-center gap-2 text-[11px] font-bold tracking-[0.3em] text-muted-foreground uppercase">
      {children}
      {count !== undefined ? (
        <span className="rounded-[4px] bg-primary px-1.5 py-0.5 text-[11px] leading-none tracking-normal text-primary-foreground">
          {count}
        </span>
      ) : null}
    </h3>
  );
}

function BookingSection({
  label,
  count,
  items,
  defaultLink,
  autoMeet,
  focusId,
  autoAction,
}: {
  label: string;
  count?: number;
  items: BookingItem[];
  defaultLink: string;
  autoMeet: boolean;
  focusId: string | null;
  autoAction: RowAutoAction | null;
}) {
  if (items.length === 0) return null;
  return (
    <section className="flex flex-col gap-3" aria-label={label}>
      <SectionLabel count={count}>{label}</SectionLabel>
      <ul className="flex flex-col gap-3">
        {items.map((item) => (
          <BookingRow
            key={item.id}
            item={item}
            defaultLink={defaultLink}
            autoMeet={autoMeet}
            focused={item.id === focusId}
            autoAction={item.id === focusId ? autoAction : null}
          />
        ))}
      </ul>
    </section>
  );
}

function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl bg-card px-6 py-12 text-center lg:py-16">
      <CalendarDays
        className="size-10 text-muted-foreground"
        strokeWidth={1.5}
        aria-hidden="true"
      />
      <p className="font-display text-[24px] leading-none text-foreground lg:text-l">{title}</p>
      <p className="max-w-[420px] text-tiny text-muted-foreground">{body}</p>
    </div>
  );
}

/**
 * Cabinet → Bookings for FREE 1:1 sessions (Figma page "Admin Panel" = the user cabinet:
 * `617:5594` Requests, `638:6842` expanded, `618:5906` Sessions with me, `639:7367` My bookings,
 * `617:5873` empty, `708:9121` Member; mobile `1074:9135`, `1075:14934`, `1075:15002`).
 *
 * A Mindsetter sees Requests / Sessions with me / My bookings; a Member sees My bookings only
 * (only Mindsetters receive requests). The tab lives in `?tab=`. Events tabs and the "Events
 * invitations" block of the design are out of scope for this step and not rendered.
 */
export default async function DashboardBookingsPage({ params, searchParams }: BookingsPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('bookings');

  const [cabinet, user] = await Promise.all([loadCabinetProfile(), getCurrentUser()]);
  if (!cabinet || !user) notFound();

  const isMindsetter = cabinet.accountType === 'mindsetter';
  const autoMeet = isMindsetter && isAutoMeetEnabled();
  const [overview, defaultLink] = await Promise.all([
    loadBookingsOverview(user.id),
    isMindsetter ? loadMeetingLink(user.id) : Promise.resolve(''),
  ]);

  const query = await searchParams;
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const requested = first(query.tab);

  // `?session=<id>[&do=accept|decline|review|change]` (links from the notifications bell): that
  // row is scrolled to, highlighted and expanded, and the dialog opens once. Only an id the
  // viewer really has is honoured; the tab follows the row (it may have moved, e.g. a request
  // that was accepted since the notification was sent).
  const sessionParam = first(query.session);
  const doParam = first(query.do);
  const autoAction: RowAutoAction | null =
    doParam === 'accept' || doParam === 'decline' || doParam === 'review' || doParam === 'change'
      ? doParam
      : null;
  const focusTab: TabKey | null = !sessionParam
    ? null
    : overview.requests.some((item) => item.id === sessionParam)
      ? 'requests'
      : [...overview.withMe.upcoming, ...overview.withMe.past].some(
            (item) => item.id === sessionParam,
          )
        ? 'with-me'
        : [...overview.mine.waiting, ...overview.mine.upcoming, ...overview.mine.past].some(
              (item) => item.id === sessionParam,
            )
          ? 'mine'
          : null;
  const focusId = focusTab ? (sessionParam ?? null) : null;
  const allowed: TabKey[] = isMindsetter ? ['requests', 'with-me', 'mine'] : ['mine'];
  // A Mindsetter lands where there is something to do: waiting requests, then upcoming sessions
  // with them, then their own bookings.
  const fallback: TabKey = !isMindsetter
    ? 'mine'
    : overview.requests.length > 0
      ? 'requests'
      : overview.withMe.upcoming.length > 0
        ? 'with-me'
        : 'mine';
  const tab: TabKey =
    focusTab && allowed.includes(focusTab)
      ? focusTab
      : allowed.includes(requested as TabKey)
        ? (requested as TabKey)
        : fallback;

  const tabs: { key: TabKey; label: string }[] = allowed.map((key) => ({
    key,
    label:
      key === 'requests'
        ? t('tabs.requests')
        : key === 'with-me'
          ? t('tabs.withMe')
          : t('tabs.mine'),
  }));

  const mine = overview.mine;
  const mineEmpty = mine.waiting.length + mine.upcoming.length + mine.past.length === 0;
  const withMeEmpty = overview.withMe.upcoming.length + overview.withMe.past.length === 0;

  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="font-display text-[24px] font-normal text-foreground lg:text-m">
          {t('title')}
        </h2>
        <p className="text-tiny text-muted-foreground">{t('subtitle')}</p>
      </div>

      {/* A link (e.g. an old notification) to a booking the viewer no longer has / can act on. */}
      {sessionParam && !focusTab ? (
        <p
          role="status"
          className="rounded-lg border border-[#2a2a2a] bg-white/[0.06] px-4 py-3 text-tiny text-muted-foreground"
        >
          {t('linkGone')}
        </p>
      ) : null}

      {/* Links, not a client tablist: the tab is in the URL, so it survives a reload and a share.
          Scrolls sideways inside itself on a phone (the design clips the last pill the same way). */}
      {tabs.length > 1 ? (
        <nav
          aria-label={t('tabsLabel')}
          className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden"
        >
          <ul className="flex w-max gap-2 lg:w-auto lg:gap-8">
            {tabs.map(({ key, label }) => {
              const active = key === tab;
              return (
                <li key={key}>
                  <Link
                    href={`/dashboard/bookings?tab=${key}`}
                    aria-current={active ? 'page' : undefined}
                    scroll={false}
                    className={cn(
                      'inline-flex items-center gap-2 rounded-full border px-4 py-2 text-base whitespace-nowrap transition-colors',
                      'lg:rounded-none lg:border-0 lg:border-b-2 lg:px-1 lg:pb-2',
                      active
                        ? 'border-primary bg-primary text-primary-foreground lg:bg-transparent lg:text-foreground'
                        : 'border-border text-muted-foreground hover:text-foreground lg:border-transparent',
                    )}
                  >
                    {label}
                    {key === 'requests' && overview.requests.length > 0 ? (
                      <span
                        className={cn(
                          'rounded-[4px] px-1.5 py-0.5 text-[11px] leading-none',
                          active
                            ? 'bg-primary-foreground/20 lg:bg-primary lg:text-primary-foreground'
                            : 'bg-primary text-primary-foreground',
                        )}
                      >
                        {overview.requests.length}
                      </span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      ) : null}

      <div className="flex flex-col gap-8">
        {tab === 'requests' ? (
          overview.requests.length === 0 ? (
            <EmptyState title={t('empty.requests.title')} body={t('empty.requests.body')} />
          ) : (
            <BookingSection
              label={t('sections.requests')}
              count={overview.requests.length}
              items={overview.requests}
              defaultLink={defaultLink}
              autoMeet={autoMeet}
              focusId={focusId}
              autoAction={autoAction}
            />
          )
        ) : null}

        {tab === 'with-me' ? (
          withMeEmpty ? (
            <EmptyState title={t('empty.withMe.title')} body={t('empty.withMe.body')} />
          ) : (
            <>
              <BookingSection
                label={t('sections.upcoming')}
                items={overview.withMe.upcoming}
                defaultLink={defaultLink}
                autoMeet={autoMeet}
                focusId={focusId}
                autoAction={autoAction}
              />
              <BookingSection
                label={t('sections.past')}
                items={overview.withMe.past}
                defaultLink={defaultLink}
                autoMeet={autoMeet}
                focusId={focusId}
                autoAction={autoAction}
              />
            </>
          )
        ) : null}

        {tab === 'mine' ? (
          mineEmpty ? (
            <EmptyState title={t('empty.mine.title')} body={t('empty.mine.body')} />
          ) : (
            <>
              <BookingSection
                label={t('sections.waiting')}
                items={mine.waiting}
                defaultLink={defaultLink}
                autoMeet={autoMeet}
                focusId={focusId}
                autoAction={autoAction}
              />
              <BookingSection
                label={t('sections.upcoming')}
                items={mine.upcoming}
                defaultLink={defaultLink}
                autoMeet={autoMeet}
                focusId={focusId}
                autoAction={autoAction}
              />
              <BookingSection
                label={t('sections.past')}
                items={mine.past}
                defaultLink={defaultLink}
                autoMeet={autoMeet}
                focusId={focusId}
                autoAction={autoAction}
              />
            </>
          )
        ) : null}
      </div>
    </section>
  );
}
