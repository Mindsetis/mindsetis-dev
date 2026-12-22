/**
 * Zod schemas for the transactional email layer (`lib/email/`, stage 0.9).
 *
 * Two layers, both validated (Zod-at-every-boundary):
 *   1. `enqueueEmailEnvelopeSchema` — the caller-facing envelope (recipient, locale,
 *      dedup key) that's the same shape regardless of template.
 *   2. Per-template prop schemas (`verificationEmailPropsSchema`, ...), keyed by
 *      `template_key` in `emailTemplatePropsSchema` — so e.g. `actionUrl` is checked to
 *      actually be a URL before it's baked into rendered HTML that gets queued/sent.
 */
import { z } from 'zod';

import { emailSchema, localeSchema } from './common';

/** Supported email UI locales — reuses the shared `localeSchema` (mirrors `i18n/routing.ts`). */
export type EmailLocale = z.infer<typeof localeSchema>;

/**
 * A URL that must use the `http:`/`https:` protocol. Rejects `javascript:`, `data:`, and
 * other schemes that would be unsafe to embed as a link/button `href` in rendered email
 * HTML, even though they pass plain `z.string().url()`.
 */
export const httpUrlSchema = z
  .string()
  .trim()
  .url('actionUrl must be a valid URL.')
  .refine(
    (value) => {
      try {
        return ['http:', 'https:'].includes(new URL(value).protocol);
      } catch {
        return false;
      }
    },
    { message: 'actionUrl must be an http(s) URL.' },
  );

export const enqueueEmailEnvelopeSchema = z.object({
  to: emailSchema,
  /**
   * Display name for the `To:` header. Header-significant characters (`<>",;:@\` and line
   * breaks) are stripped — guests type this name, and left raw it could spoof the display name
   * or smuggle extra recipients into `Name <addr>`. The Edge Function also quotes it on send.
   */
  toName: z
    .string()
    .transform((v) =>
      v
        .replace(/[<>"\\,;:@\r\n\t]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .pipe(z.string().min(1, 'Name is too short.').max(200, 'Name is too long.'))
    .optional(),
  locale: localeSchema.default('en'),
  /**
   * Optional idempotency key (e.g. `'session_reminder_24h:<session_id>'`). Mirrors
   * `email_messages.dedup_key` — a partial unique index only enforces uniqueness when
   * non-null, so most one-off emails can omit this entirely.
   */
  dedupKey: z
    .string()
    .trim()
    .min(1, 'dedupKey cannot be empty.')
    .max(200, 'dedupKey is too long.')
    .optional(),
  /** Optional Reply-To (`email_messages.reply_to`) — e.g. the user's address on a support request. */
  replyTo: emailSchema.optional(),
});
export type EnqueueEmailEnvelope = z.infer<typeof enqueueEmailEnvelopeSchema>;

/** `verification` template props — email verification / activation link. */
export const verificationEmailPropsSchema = z.object({
  actionUrl: httpUrlSchema,
  userName: z.string().trim().min(1).max(200).optional(),
});
export type VerificationEmailProps = z.infer<typeof verificationEmailPropsSchema>;

/** `password_reset` template props — password reset link. */
export const passwordResetEmailPropsSchema = z.object({
  actionUrl: httpUrlSchema,
  userName: z.string().trim().min(1).max(200).optional(),
});
export type PasswordResetEmailProps = z.infer<typeof passwordResetEmailPropsSchema>;

/**
 * `generic` template props — free-form heading/body (+ optional CTA) for one-off or
 * future admin-composed sends. Unlike `verification`/`password_reset`, the copy itself
 * is caller-supplied rather than pulled from the `email` i18n namespace.
 */
export const genericEmailPropsSchema = z.object({
  heading: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(5000),
  actionUrl: httpUrlSchema.optional(),
  actionLabel: z.string().trim().min(1).max(100).optional(),
});
export type GenericEmailProps = z.infer<typeof genericEmailPropsSchema>;

/**
 * `welcome` template props — post-signup informational/receipt email (registration wizard
 * step 3). NOT a confirmation gate: `actionUrl` is a plain link back to the app (the Congrats
 * screen, `/welcome`), not a token link — nothing about the account depends on this ever
 * being clicked. See `lib/auth/send-welcome-email.ts` for the sender and
 * `app/[locale]/(auth)/actions.ts#signUp`'s doc comment for why the account no longer needs
 * one.
 */
export const welcomeEmailPropsSchema = z.object({
  actionUrl: httpUrlSchema,
  userName: z.string().trim().min(1).max(200).optional(),
});
export type WelcomeEmailProps = z.infer<typeof welcomeEmailPropsSchema>;

/**
 * `ambassador_application` template props — receipt for the homepage "Apply for Ambassadorship"
 * popup (`submitAmbassadorApplication`). `isGuest` switches in the "you must create an account
 * with this email to become an Ambassador" paragraph; `signUpUrl` is that paragraph's button and
 * is only sent for guests.
 */
export const ambassadorApplicationEmailPropsSchema = z.object({
  userName: z.string().trim().min(1).max(200).optional(),
  isGuest: z.boolean(),
  signUpUrl: httpUrlSchema.optional(),
});
export type AmbassadorApplicationEmailProps = z.infer<typeof ambassadorApplicationEmailPropsSchema>;

/**
 * `support_request` template props — the Help & Support dialog's message, sent to the TEAM's
 * support mailbox (`submitHelpSupport`). `userAgent` is taken from the request headers server-side
 * and `page` is the client-reported path; both are display-only context for whoever answers.
 */
export const supportRequestEmailPropsSchema = z.object({
  userId: z.string().trim().min(1).max(100),
  userEmail: emailSchema,
  message: z.string().trim().min(1).max(5000),
  page: z.string().trim().max(1000).optional(),
  userAgent: z.string().trim().max(500).optional(),
  uiLocale: localeSchema,
});
export type SupportRequestEmailProps = z.infer<typeof supportRequestEmailPropsSchema>;

/** What happened to a free 1:1 session (`docs/sessions-step1.md`). */
export const SESSION_NOTICE_KINDS = [
  'request',
  'accepted',
  'declined',
  'cancelled',
  'reminder_24h',
  'reminder_1h',
  // Step 2 (`docs/sessions-step2.md`).
  'time_proposed',
  'time_accepted',
  'time_declined',
  'follow_up',
  'review_received',
  'cancelled_by_admin',
  // 22.12.2026: another time suggested for a request that isn't accepted yet.
  'request_time_proposed',
] as const;
export type SessionNoticeKind = (typeof SESSION_NOTICE_KINDS)[number];

/**
 * `session_notice` template props — every email about a free 1:1 session, one template with a
 * `kind` (01.12.2026). `whenLabel` is pre-formatted by the sender in the RECIPIENT's time zone
 * ("Tue, 8 Dec 2026, 18:00 (Europe/Kyiv)"), so the template never does date maths. `message` is
 * the booker's request text (request email only); `meetingUrl` only once the session is accepted.
 */
export const sessionNoticeEmailPropsSchema = z.object({
  kind: z.enum(SESSION_NOTICE_KINDS),
  recipientName: z.string().trim().min(1).max(200).optional(),
  otherName: z.string().trim().min(1).max(200),
  whenLabel: z.string().trim().min(1).max(160),
  durationMin: z.number().int().min(15).max(240),
  topic: z.string().trim().max(200).optional(),
  message: z.string().trim().max(1000).optional(),
  meetingUrl: httpUrlSchema.optional(),
  actionUrl: httpUrlSchema,
  /** Step 2: the proposed time (`time_proposed`, `request_time_proposed`), like `whenLabel`. */
  newWhenLabel: z.string().trim().min(1).max(160).optional(),
  /** Step 2: the star rating of a new review (`review_received`). */
  rating: z.number().int().min(1).max(5).optional(),
  /** Review text (`review_received`) or the reason given (`declined`, `cancelled`, `cancelled_by_admin`). */
  note: z.string().trim().max(1000).optional(),
});
export type SessionNoticeEmailProps = z.infer<typeof sessionNoticeEmailPropsSchema>;

/** What the team is told about (`team_notice`, 09.12.2026). */
export const TEAM_NOTICE_KINDS = [
  'catalog_request',
  'ambassador_application',
  'session_report',
  'profile_review',
  // 15.12.2026: "Send for review again" and a Member who finished the Mindsetter profile.
  'profile_resubmitted',
  'new_mindsetter',
] as const;
export type TeamNoticeKind = (typeof TEAM_NOTICE_KINDS)[number];

/**
 * `team_notice` template props — an internal email to the team inbox (`TEAM_INBOX_EMAIL`) about
 * something waiting in the admin panel. English only, like the admin panel. `rows` are label /
 * value pairs shown as a small table; `message` is the person's own text, if any; `actionUrl`
 * opens the right admin page.
 */
export const teamNoticeEmailPropsSchema = z.object({
  kind: z.enum(TEAM_NOTICE_KINDS),
  rows: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(60),
        value: z.string().trim().min(1).max(500),
      }),
    )
    .max(12),
  message: z.string().trim().max(5000).optional(),
  actionUrl: httpUrlSchema,
});
export type TeamNoticeEmailProps = z.infer<typeof teamNoticeEmailPropsSchema>;

/**
 * `profile_review` template props — tells a person the team approved their profile for the
 * catalog (`docs/moderation-order-roles.md`). A rejection is a letter the team edits before
 * sending instead (`lib/email/letters.ts`).
 */
export const profileReviewEmailPropsSchema = z.object({
  recipientName: z.string().trim().min(1).max(200).optional(),
  actionUrl: httpUrlSchema,
});
export type ProfileReviewEmailProps = z.infer<typeof profileReviewEmailPropsSchema>;

/**
 * `template_key` -> props-schema map. The single source of truth for which template
 * keys exist; `lib/email/registry.tsx` maps the same keys to renderers, and
 * `email_messages.template_key` (free text in the DB) is expected to only ever contain
 * one of these keys from our own code.
 */
export const emailTemplatePropsSchema = {
  verification: verificationEmailPropsSchema,
  password_reset: passwordResetEmailPropsSchema,
  generic: genericEmailPropsSchema,
  welcome: welcomeEmailPropsSchema,
  ambassador_application: ambassadorApplicationEmailPropsSchema,
  support_request: supportRequestEmailPropsSchema,
  session_notice: sessionNoticeEmailPropsSchema,
  team_notice: teamNoticeEmailPropsSchema,
  profile_review: profileReviewEmailPropsSchema,
} as const;

export type EmailTemplateKey = keyof typeof emailTemplatePropsSchema;

export type EmailTemplatePropsMap = {
  [K in EmailTemplateKey]: z.infer<(typeof emailTemplatePropsSchema)[K]>;
};
