import type { DurationPrices } from '@/lib/sessions/prices';
import type { SessionDuration, WeeklyAvailability } from '@/lib/validation/mindsetter';

/** What the booking page hands to the client: the Mindsetter's public booking settings, nothing else. */
export type BookingMindsetter = {
  username: string;
  name: string;
  avatarUrl: string | null;
  /** The Mindsetter's IANA zone — their weekly hours are read in it. */
  timeZone: string;
  /** "About your sessions" from Sessions Setup, or null when not filled in. */
  description: string | null;
  durations: SessionDuration[];
  /** Usual price (cents) by length — shown, never charged while paid sessions are closed. */
  prices: DurationPrices;
  topics: string[];
  weekly: WeeklyAvailability;
};

/** A taken time, as ISO strings (they cross the server → client boundary). */
export type BusyIso = { startsAt: string; endsAt: string };

/** The booking steps in order; `sent` follows them and has no number. */
export const BOOKING_STEPS = ['overview', 'time', 'details', 'confirm'] as const;
export type BookingStep = (typeof BOOKING_STEPS)[number];
