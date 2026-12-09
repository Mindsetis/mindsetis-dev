import type { WeeklyAvailability } from '@/lib/validation/mindsetter';

/** What the booking page hands to the client: the Mindsetter's public booking settings, nothing else. */
export type BookingMindsetter = {
  username: string;
  name: string;
  avatarUrl: string | null;
  /** The Mindsetter's IANA zone — their weekly hours are read in it. */
  timeZone: string;
  durations: number[];
  topics: string[];
  weekly: WeeklyAvailability;
};

/** A taken time, as ISO strings (they cross the server → client boundary). */
export type BusyIso = { startsAt: string; endsAt: string };

export const BOOKING_STEPS = 3;
