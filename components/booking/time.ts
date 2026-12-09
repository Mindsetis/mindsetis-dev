import { canonicalTimeZone, isValidTimeZone, zonedParts } from '@/lib/sessions/slots';

/**
 * Date/time helpers of the booking flow. Everything here is client-safe and works on two kinds of
 * values: real instants (`Date`) shown in the VIEWER's IANA zone, and pure calendar dates
 * (`YYYY-MM-DD` keys, computed with UTC arithmetic so daylight-saving shifts never skip or repeat
 * a day).
 */

/** Intl locale for the active app locale (`en` / `es`). */
export function intlLocale(locale: string): string {
  return locale === 'es' ? 'es-ES' : 'en-US';
}

/** `YYYY-MM-DD` key of a calendar date. `month` is 1-based and may overflow (handled by Date). */
export function dateKey(year: number, month: number, day: number): string {
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.toISOString().slice(0, 10);
}

/** The pure calendar date behind a key, as a UTC-noon `Date` (safe to format with `timeZone: 'UTC'`). */
export function keyToDate(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1, 12));
}

export function addDays(key: string, days: number): string {
  const d = keyToDate(key);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Today's calendar date in `timeZone`. */
export function todayKey(now: Date, timeZone: string): string {
  const p = zonedParts(now, timeZone);
  return dateKey(p.year, p.month, p.day);
}

/** `["2026-12-02", …]` — `count` consecutive days starting at `from`. */
export function daysFrom(from: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addDays(from, i));
}

/** "GMT+2" / "GMT+5:30" / "GMT" for `timeZone` at `instant`. */
export function gmtOffsetLabel(timeZone: string, instant: Date): string {
  try {
    const part = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortOffset' })
      .formatToParts(instant)
      .find((p) => p.type === 'timeZoneName');
    return part?.value ?? 'GMT';
  } catch {
    return 'GMT';
  }
}

/** "Warsaw" out of "Europe/Warsaw"; "Argentina / Buenos Aires" stays readable. */
export function zoneCity(timeZone: string): string {
  const parts = timeZone.split('/');
  return (parts[parts.length - 1] ?? timeZone).replace(/_/g, ' ');
}

/** "Europe/Warsaw (GMT+2)" — the select's option text. */
export function zoneOptionLabel(timeZone: string, instant: Date): string {
  return `${timeZone.replace(/_/g, ' ')} (${gmtOffsetLabel(timeZone, instant)})`;
}

/** "09:30" — 24-hour clock, as the design's slot buttons. */
export function formatClock(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(instant);
}

/** "Wed, Oct 14" for a pure calendar date. */
export function formatDayShort(key: string, locale: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(keyToDate(key));
}

/** "Wednesday, October 14" — the accessible name of a day button. */
export function formatDayLong(key: string, locale: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(keyToDate(key));
}

/** "THU" (the caller upper-cases with CSS) for a pure calendar date. */
export function formatWeekdayShort(key: string, locale: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { timeZone: 'UTC', weekday: 'short' }).format(
    keyToDate(key),
  );
}

/** "October 2026". */
export function formatMonthYear(year: number, month: number, locale: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: 'UTC',
    month: 'long',
    year: 'numeric',
  }).format(new Date(Date.UTC(year, month - 1, 1, 12)));
}

/** "Wed, Oct 14, 10:30 AM (GMT+2)" — the confirm step's session time in the viewer's zone. */
export function formatSessionTime(instant: Date, timeZone: string, locale: string): string {
  const label = new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    // 24-hour, like the slot buttons and the cabinet.
    hourCycle: 'h23',
  }).format(instant);
  return `${label} (${gmtOffsetLabel(timeZone, instant)})`;
}

const FALLBACK_ZONES = [
  'UTC',
  'America/Los_Angeles',
  'America/Denver',
  'America/Chicago',
  'America/New_York',
  'America/Sao_Paulo',
  'Atlantic/Reykjavik',
  'Europe/London',
  'Europe/Madrid',
  'Europe/Paris',
  'Europe/Berlin',
  'Europe/Warsaw',
  'Europe/Kyiv',
  'Europe/Istanbul',
  'Asia/Dubai',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
  'Pacific/Auckland',
];

/** Zones for the picker: every zone this browser knows, plus the ones the page needs, sorted. */
export function zoneChoices(extra: string[]): string[] {
  let known: string[] = FALLBACK_ZONES;
  try {
    const all = (
      Intl as unknown as { supportedValuesOf?: (key: 'timeZone') => string[] }
    ).supportedValuesOf?.('timeZone');
    if (all && all.length > 0) known = all;
  } catch {
    // keep the short list
  }
  return Array.from(new Set([...known, ...extra.filter(isValidTimeZone)])).sort((a, b) =>
    a.localeCompare(b),
  );
}

/** The browser's own zone, or `UTC` when it can't be read. */
export function detectTimeZone(): string {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return isValidTimeZone(zone) ? canonicalTimeZone(zone) : 'UTC';
  } catch {
    return 'UTC';
  }
}
