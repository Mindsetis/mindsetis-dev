import {
  MAX_SESSION_PRICE,
  MIN_SESSION_PRICE,
  SESSION_DURATIONS,
  type SessionDuration,
} from '@/lib/validation/mindsetter';

/**
 * Prices a Mindsetter sets per session length (`session_settings.duration_prices`). DISPLAY ONLY
 * while paid sessions are closed (`lib/config/payments.ts`): members see the usual price next to
 * "Free now", nothing is charged. Client-safe: no server imports.
 */

/** Cents by session length; a missing length has no price. */
export type DurationPrices = Partial<Record<SessionDuration, number>>;

/** Same limits as the form and the database check (`session_settings_duration_prices_check`). */
function isValidSessionPrice(cents: unknown): cents is number {
  return (
    typeof cents === 'number' &&
    Number.isInteger(cents) &&
    cents >= MIN_SESSION_PRICE * 100 &&
    cents <= MAX_SESSION_PRICE * 100
  );
}

/**
 * Keeps only real prices of the given lengths — used on the stored jsonb (never trusted as is) and
 * on the form's values before saving (a price typed for a length that was then switched off).
 */
export function pickDurationPrices(value: unknown, durations: readonly number[]): DurationPrices {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const record = value as Record<string, unknown>;
  const prices: DurationPrices = {};
  for (const minutes of SESSION_DURATIONS) {
    const cents = record[String(minutes)];
    if (durations.includes(minutes) && isValidSessionPrice(cents)) prices[minutes] = cents;
  }
  return prices;
}

/** "$120" / "$99.50" — in the reader's own number format. */
export function formatSessionPrice(cents: number, locale: string): string {
  return new Intl.NumberFormat(locale === 'es' ? 'es-ES' : 'en-US', {
    style: 'currency',
    currency: 'USD',
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}
