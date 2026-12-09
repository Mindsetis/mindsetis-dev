'use client';

import { useEffect, useLayoutEffect, useState } from 'react';

import { canonicalTimeZone } from '@/lib/sessions/slots';

/**
 * Time helpers for the cabinet Bookings screen. Everything is shown in the VIEWER's zone, which
 * only the browser knows, so the server render (and the first client render, to keep hydration
 * identical) uses UTC and the real zone is swapped in right after hydration.
 */

/** `useLayoutEffect` on the client (swap before paint), a no-op on the server. */
const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

function detectViewerZone(): string {
  try {
    return canonicalTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
  } catch {
    return 'UTC';
  }
}

/**
 * The browser's IANA zone. Always `'UTC'` for the server render and the hydration render, then
 * swapped in a layout effect (before paint). Plain state + effect on purpose: it re-runs on EVERY
 * mount (also after a client-side navigation or a locale switch), so a screen can never stay on
 * the server snapshot the way a never-notifying external store could.
 */
export function useViewerTimeZone(): string {
  const [zone, setZone] = useState('UTC');
  useIsomorphicLayoutEffect(() => {
    setZone(detectViewerZone());
  }, []);
  return zone;
}

/** Current time, refreshed every 30 s; `0` on the server / during hydration (= "not known yet"). */
export function useNow(): number {
  const [now, setNow] = useState(0);
  useIsomorphicLayoutEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 60_000) * 60_000);
    tick();
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

/** Safe `Intl.DateTimeFormat`: a bad zone string from the database falls back to UTC. */
function formatter(locale: string, timeZone: string, options: Intl.DateTimeFormatOptions) {
  try {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone });
  } catch {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
  }
}

/** "Mon, 12 Aug" */
export function formatDay(iso: string, locale: string, timeZone: string): string {
  return formatter(locale, timeZone, { weekday: 'short', day: 'numeric', month: 'short' }).format(
    new Date(iso),
  );
}

/** "12 Aug" (no weekday) */
export function formatShortDay(iso: string, locale: string, timeZone: string): string {
  return formatter(locale, timeZone, { day: 'numeric', month: 'short' }).format(new Date(iso));
}

/** "14:00" — 24 h, like the design. */
export function formatClock(iso: string, locale: string, timeZone: string): string {
  return formatter(locale, timeZone, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso));
}

/** "GMT+3" */
export function formatZone(iso: string, locale: string, timeZone: string): string {
  const part = formatter(locale, timeZone, { timeZoneName: 'shortOffset' })
    .formatToParts(new Date(iso))
    .find((p) => p.type === 'timeZoneName');
  return part?.value ?? timeZone;
}

/** "Mon, 12 Aug · 14:00" */
export function formatDayAndClock(iso: string, locale: string, timeZone: string): string {
  return `${formatDay(iso, locale, timeZone)} · ${formatClock(iso, locale, timeZone)}`;
}

/** "Mon, 12 Aug · 14:00–14:45 GMT+3" for the expanded view. */
export function formatRange(
  startIso: string,
  endIso: string,
  locale: string,
  timeZone: string,
): string {
  return `${formatDay(startIso, locale, timeZone)} · ${formatClock(startIso, locale, timeZone)}–${formatClock(endIso, locale, timeZone)}`;
}

/** Whether a zone string is one `Intl` accepts. */
export function isValidTimeZone(zone: string | null | undefined): zone is string {
  if (!zone) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The room opens this long before the start. */
export const JOIN_OPENS_BEFORE_MS = 10 * 60 * 1000;
