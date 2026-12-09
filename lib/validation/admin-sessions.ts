import { z } from 'zod';

import { adminPagingSchema } from '@/lib/validation/admin';

/**
 * Admin panel: Sessions, Reports and Reviews (01.12.2026) — list filters and Server Action
 * inputs. Every filter field `.catch(undefined)`, so a stale URL degrades to "no filter".
 */

export const SESSION_STATUSES = [
  'requested',
  'scheduled',
  'completed',
  'disputed',
  'cancelled',
  'declined',
  'expired',
] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

export const REPORT_REASONS = ['did_not_take_place', 'no_show', 'technical', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const REPORT_STATUSES = ['open', 'resolved'] as const;
export const REPORT_OUTCOMES = ['took_place', 'did_not_take_place'] as const;
export type ReportOutcome = (typeof REPORT_OUTCOMES)[number];

const searchText = z.string().trim().max(120).optional().catch(undefined);
const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()))
  .optional()
  .catch(undefined);

/** `/admin/sessions`: search, status, date range of the start, "has a report", sort. */
export const adminSessionsFilterSchema = adminPagingSchema.extend({
  q: searchText,
  status: z.enum(SESSION_STATUSES).optional().catch(undefined),
  from: isoDay,
  to: isoDay,
  report: z.enum(['yes', 'no']).optional().catch(undefined),
  sort: z.enum(['starts_asc', 'starts_desc']).optional().catch(undefined),
});
export type AdminSessionsFilter = z.infer<typeof adminSessionsFilterSchema>;

/** `/admin/reports`. */
export const adminReportsFilterSchema = adminPagingSchema.extend({
  q: searchText,
  status: z.enum(REPORT_STATUSES).optional().catch(undefined),
  reason: z.enum(REPORT_REASONS).optional().catch(undefined),
});
export type AdminReportsFilter = z.infer<typeof adminReportsFilterSchema>;

/** `/admin/reviews`. */
export const adminReviewsFilterSchema = adminPagingSchema.extend({
  q: searchText,
  visibility: z.enum(['visible', 'hidden']).optional().catch(undefined),
  rating: z.enum(['1', '2', '3', '4', '5']).optional().catch(undefined),
});
export type AdminReviewsFilter = z.infer<typeof adminReviewsFilterSchema>;

const uuid = z.string().uuid();

/** "Cancel session": the reason is required and goes into the e-mail to both people. */
export const adminCancelSessionSchema = z.object({
  sessionId: uuid,
  reason: z.string().trim().min(1, 'Please give a reason.').max(500),
});
export type AdminCancelSessionInput = z.infer<typeof adminCancelSessionSchema>;

export const adminResolveReportsSchema = z.object({
  sessionId: uuid,
  outcome: z.enum(REPORT_OUTCOMES),
  note: z.string().trim().max(1000).optional(),
});
export type AdminResolveReportsInput = z.infer<typeof adminResolveReportsSchema>;

export const adminReviewHiddenSchema = z.object({
  reviewId: uuid,
  hidden: z.boolean(),
  reason: z.string().trim().max(500).optional(),
});
export type AdminReviewHiddenInput = z.infer<typeof adminReviewHiddenSchema>;
