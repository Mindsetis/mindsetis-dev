/**
 * Zod for FREE 1:1 session booking, step 1 (`docs/sessions-step1.md`). Shared by the booking
 * form, the cabinet and their Server Actions.
 */
import { z } from 'zod';

import { isAllowedMeetingHost, SESSION_REPORT_REASONS, SESSION_RULES } from '@/lib/sessions/rules';

import { vmsg } from './messages';
import { SESSION_DURATIONS } from './mindsetter';

/**
 * A meeting link a person can click: an absolute https URL on a known meeting service
 * (`MEETING_HOSTS`), no credentials, ≤500 chars.
 */
export const meetingUrlSchema = z
  .string()
  .trim()
  .max(500, vmsg('meetingUrlInvalid'))
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        isAllowedMeetingHost(url.hostname)
      );
    } catch {
      return false;
    }
  }, vmsg('meetingUrlInvalid'));

/** Booking form → `requestSession`. `timeZone` is the booker's own (for their emails). */
export const requestSessionSchema = z.object({
  mindsetterUsername: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[a-z0-9_]+$/i),
  startsAt: z.string().datetime({ offset: true }),
  durationMin: z
    .number()
    .int()
    .refine((value) => (SESSION_DURATIONS as readonly number[]).includes(value)),
  topic: z.string().trim().max(200).optional(),
  message: z
    .string()
    .trim()
    .min(1, vmsg('sessionRequestRequired'))
    .max(
      SESSION_RULES.maxRequestMessageLength,
      vmsg('sessionRequestMax', { max: SESSION_RULES.maxRequestMessageLength }),
    ),
  timeZone: z.string().trim().max(64).optional(),
  /** The Session Agreement checkbox: a request without it is refused. */
  agreementAccepted: z.literal(true),
});
export type RequestSessionInput = z.infer<typeof requestSessionSchema>;

/** The request form's own fields (step 2), validated client-side before the summary step. */
export const sessionRequestFieldsSchema = requestSessionSchema.pick({ topic: true, message: true });
export type SessionRequestFields = z.input<typeof sessionRequestFieldsSchema>;

export const sessionIdSchema = z.object({ sessionId: z.string().uuid() });

export const acceptSessionSchema = sessionIdSchema.extend({
  /**
   * The Mindsetter's own link. Optional only where the app makes Google Meet links itself
   * (`docs/google-meet.md`); the action asks for it otherwise.
   */
  meetingUrl: meetingUrlSchema.optional(),
  /** Also keep this link as the Mindsetter's default for the next requests. */
  saveAsDefault: z.boolean().default(false),
});

/**
 * The Accept dialog's own field: empty / absent while the app makes the Google Meet link (the
 * field is hidden then); the dialog itself insists on a link when the field is shown.
 */
export const acceptLinkFieldsSchema = z.object({
  meetingUrl: z.union([z.literal(''), meetingUrlSchema]).optional(),
});

export const declineSessionSchema = sessionIdSchema.extend({
  reason: z.string().trim().max(500).optional(),
});

export const cancelSessionSchema = sessionIdSchema.extend({
  reason: z.string().trim().max(500).optional(),
});

/** Sessions Setup → the Mindsetter's default meeting link; empty removes it. */
export const meetingLinkSchema = z.object({
  meetingUrl: z.union([z.literal(''), meetingUrlSchema]),
});

// ---- Step 2 (`docs/sessions-step2.md`) -------------------------------------------------------

/** "Change the time" / "Suggest another time" → `proposeNewTime`. */
export const proposeTimeSchema = sessionIdSchema.extend({
  startsAt: z.string().datetime({ offset: true }),
  /** Only when the Mindsetter suggests a time on a still-unanswered request (the link to send). */
  meetingUrl: meetingUrlSchema.optional(),
  /** Also keep this link as the Mindsetter's default. */
  saveAsDefault: z.boolean().default(false),
});

export const proposalIdSchema = z.object({ proposalId: z.string().uuid() });

export const respondToProposalSchema = proposalIdSchema.extend({
  accept: z.boolean(),
});

export const reportSessionSchema = sessionIdSchema
  .extend({
    reason: z.enum(SESSION_REPORT_REASONS),
    details: z
      .string()
      .trim()
      .max(SESSION_RULES.maxReportLength, vmsg('reportMax', { max: SESSION_RULES.maxReportLength }))
      .optional(),
  })
  .superRefine((value, ctx) => {
    // "Something else" needs words; the other reasons speak for themselves.
    if (value.reason === 'other' && (value.details ?? '').length < 10) {
      ctx.addIssue({ code: 'custom', path: ['details'], message: vmsg('reportDetailsRequired') });
    }
  });
export type ReportSessionInput = z.input<typeof reportSessionSchema>;

export const reviewSessionSchema = sessionIdSchema.extend({
  rating: z.number().int().min(1, vmsg('reviewRatingRequired')).max(5),
  body: z
    .string()
    .trim()
    .max(SESSION_RULES.maxReviewLength, vmsg('reviewMax', { max: SESSION_RULES.maxReviewLength }))
    .optional(),
});
export type ReviewSessionInput = z.input<typeof reviewSessionSchema>;
