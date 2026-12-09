/**
 * Date helpers for notifications. Everything runs in the VIEWER's time zone (see
 * `components/bookings/booking-time.ts`); callers pass the zone from `useViewerTimeZone()`.
 */

function parts(ms: number, timeZone: string) {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  } catch {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  }
  const get = (type: string) =>
    Number(formatter.formatToParts(new Date(ms)).find((p) => p.type === type)?.value ?? 0);
  return { y: get('year'), m: get('month'), d: get('day') };
}

/** Whole days between the calendar day of `ms` and the calendar day of `nowMs` (viewer's zone). */
export function calendarDaysAgo(ms: number, nowMs: number, timeZone: string): number {
  const a = parts(ms, timeZone);
  const b = parts(nowMs, timeZone);
  return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86_400_000);
}

export type NotificationGroup = 'today' | 'yesterday' | 'earlier';

export function groupOf(iso: string, nowMs: number, timeZone: string): NotificationGroup {
  const days = calendarDaysAgo(Date.parse(iso), nowMs, timeZone);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return 'earlier';
}
