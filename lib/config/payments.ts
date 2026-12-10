/**
 * Whether Mindsetters can offer PAID 1:1 sessions.
 *
 * OFF since 10.12.2026 (owner): there is no payment flow yet (Stripe, payouts, the Earnings page),
 * and a Mindsetter who picked "Paid" silently stopped getting requests — only free sessions can be
 * booked. While it is off, Sessions Setup shows the Paid card as not available yet and leaves out
 * everything about payouts and refunds, the server refuses to save a paid setup, and a price saved
 * earlier is not shown on the public page.
 *
 * Turning it on is NOT enough by itself: the booking flow still takes free sessions only
 * (`loadBookableMindsetter`, `lib/sessions/server.ts`). When payments are built, this becomes the
 * admin-panel switch the spec asks for ("Togglable modules"). Client-safe: no server imports.
 */
export const PAID_SESSIONS_ENABLED = false as boolean;
