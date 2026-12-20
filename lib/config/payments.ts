/**
 * Whether Mindsetters can offer PAID 1:1 sessions.
 *
 * OFF since 10.12.2026 (owner): there is no payment flow yet (Stripe, payouts, the Earnings page),
 * and a Mindsetter who picked "Paid" silently stopped getting requests — only free sessions can be
 * booked. While it is off, Sessions Setup has no Free / Paid choice and leaves out everything about
 * payouts and refunds, and the server refuses to save a paid setup.
 *
 * Prices still exist (client call 10.12.2026): a Mindsetter can add one per session length
 * (`session_settings.duration_prices`) and members see it on the first booking step next to "Free
 * now". Display only — nothing is charged. The single `price_cents` of the paid setup stays hidden.
 *
 * Turning it on is NOT enough by itself: the booking flow still takes free sessions only
 * (`loadBookableMindsetter`, `lib/sessions/server.ts`). When payments are built, this becomes the
 * admin-panel switch the spec asks for ("Togglable modules"). Client-safe: no server imports.
 */
export const PAID_SESSIONS_ENABLED = false as boolean;
