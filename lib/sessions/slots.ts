/**
 * Free time of a Mindsetter, worked out from their weekly schedule (`session_settings`) — FREE
 * 1:1 sessions step 1 (`docs/sessions-step1.md`). Pure functions, client-safe: the booking page
 * shows these slots, and the request action re-runs the same check on the server before saving.
 *
 * Time zones without a date library: a wall-clock time in the Mindsetter's IANA zone is turned
 * into a real instant with `Intl.DateTimeFormat` (two passes, so daylight-saving changes land on
 * the right side). A wall time that doesn't exist (the hour skipped in spring) is dropped; one that
 * happens twice (the hour repeated in autumn) resolves to the later of the two.
 */
import { type Weekday, WEEKDAYS, type WeeklyAvailability } from '@/lib/validation/mindsetter';

import { SESSION_RULES } from './rules';

export type Slot = { startsAt: Date; endsAt: Date };
export type BusyRange = { startsAt: Date | string; endsAt: Date | string };

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const partsFormatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = partsFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    });
    partsFormatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Old IANA names some browsers still report → their current names (shown to people). */
const RENAMED_ZONES: Record<string, string> = {
  'Europe/Kiev': 'Europe/Kyiv',
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Europe/Uzhgorod': 'Europe/Kyiv',
  'Europe/Zaporozhye': 'Europe/Kyiv',
};

/** The current name of a zone (`Europe/Kiev` → `Europe/Kyiv`) when this runtime knows it. */
export function canonicalTimeZone(timeZone: string): string {
  const renamed = RENAMED_ZONES[timeZone];
  return renamed && isValidTimeZone(renamed) ? renamed : timeZone;
}

/** `true` when `timeZone` is an IANA zone this runtime knows. */
export function isValidTimeZone(timeZone: string | null | undefined): timeZone is string {
  if (!timeZone) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

type ZonedParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: Weekday;
};

/** The wall-clock reading of `instant` in `timeZone`. */
export function zonedParts(instant: Date, timeZone: string): ZonedParts {
  const parts = Object.fromEntries(
    formatterFor(timeZone)
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  ) as Record<string, string>;
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: (parts.weekday ?? 'Mon').slice(0, 3).toLowerCase() as Weekday,
  };
}

/** Offset of `timeZone` from UTC at `instant`, in ms (east positive). */
function offsetAt(instant: number, timeZone: string): number {
  const p = zonedParts(new Date(instant), timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - (instant - (instant % 1000));
}

/**
 * The instant at which the wall clock in `timeZone` reads `year-month-day hh:mm`, or `null`
 * when that wall time doesn't exist there (spring-forward gap).
 */
export function zonedTimeToInstant(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date | null {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const first = guess - offsetAt(guess, timeZone);
  const second = guess - offsetAt(first, timeZone);
  const result = new Date(second);
  const check = zonedParts(result, timeZone);
  if (check.hour !== hour || check.minute !== minute || check.day !== day) return null;
  return result;
}

function toMs(value: Date | string): number {
  return value instanceof Date ? value.getTime() : new Date(value).getTime();
}

function minutesOf(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export type SlotQuery = {
  weekly: WeeklyAvailability;
  /** The Mindsetter's IANA zone (`session_settings.timezone`); falls back to UTC. */
  timeZone: string | null | undefined;
  durationMin: number;
  /** Times already taken (the Mindsetter's open requests and sessions, and the booker's own). */
  busy: BusyRange[];
  now?: Date;
};

/**
 * Every bookable start in the next `bookingWindowDays`, oldest first: inside one of the
 * Mindsetter's weekly windows (the whole session must fit), on the `slotStepMinutes` grid from the
 * window's start, at least `minNoticeHours` from now, and not overlapping anything busy.
 */
export function listAvailableSlots({
  weekly,
  timeZone,
  durationMin,
  busy,
  now = new Date(),
}: SlotQuery): Slot[] {
  const zone = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  const earliest = now.getTime() + SESSION_RULES.minNoticeHours * 60 * MINUTE;
  const latest = now.getTime() + SESSION_RULES.bookingWindowDays * DAY;
  const busyRanges = busy
    .map((range) => [toMs(range.startsAt), toMs(range.endsAt)] as const)
    .filter(([start, end]) => Number.isFinite(start) && Number.isFinite(end) && end > start);

  const slots: Slot[] = [];
  const seen = new Set<number>();
  // Walk the Mindsetter's calendar days: from their "today" to the window's end (+1 day margin).
  const startDay = zonedParts(now, zone);
  const cursor = new Date(Date.UTC(startDay.year, startDay.month - 1, startDay.day));
  const days = SESSION_RULES.bookingWindowDays + 2;

  for (let i = 0; i < days; i += 1) {
    const date = new Date(cursor.getTime() + i * DAY);
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    const day = date.getUTCDate();
    const weekday = WEEKDAYS[(date.getUTCDay() + 6) % 7]!;

    for (const range of weekly[weekday] ?? []) {
      const from = minutesOf(range.from);
      const to = minutesOf(range.to);
      for (let start = from; start + durationMin <= to; start += SESSION_RULES.slotStepMinutes) {
        const instant = zonedTimeToInstant(
          year,
          month,
          day,
          Math.floor(start / 60),
          start % 60,
          zone,
        );
        if (!instant) continue;
        const startMs = instant.getTime();
        const endMs = startMs + durationMin * MINUTE;
        if (startMs < earliest || startMs > latest || seen.has(startMs)) continue;
        if (busyRanges.some(([busyStart, busyEnd]) => startMs < busyEnd && endMs > busyStart)) {
          continue;
        }
        seen.add(startMs);
        slots.push({ startsAt: instant, endsAt: new Date(endMs) });
      }
    }
  }

  return slots.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}

/** Whether `startsAt` is one of the slots `listAvailableSlots` offers right now (server check). */
export function isSlotAvailable(query: SlotQuery & { startsAt: Date }): boolean {
  const target = query.startsAt.getTime();
  return listAvailableSlots(query).some((slot) => slot.startsAt.getTime() === target);
}

export type DayPart = 'morning' | 'afternoon' | 'evening';

/** Figma groups slots by the viewer's local time: before 12:00, before 17:00, then evening. */
export function dayPart(instant: Date, timeZone: string): DayPart {
  const { hour } = zonedParts(instant, isValidTimeZone(timeZone) ? timeZone : 'UTC');
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  return 'evening';
}

/** `YYYY-MM-DD` of `instant` on the wall calendar of `timeZone` (for grouping slots by day). */
export function zonedDateKey(instant: Date, timeZone: string): string {
  const p = zonedParts(instant, isValidTimeZone(timeZone) ? timeZone : 'UTC');
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}
