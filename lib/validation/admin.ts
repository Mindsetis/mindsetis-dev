import { z } from 'zod';

import { changesLetterSchema, letterNoteSchema, letterSchema } from '@/lib/validation/letters';
import { staffRoleSchema } from '@/lib/validation/roles';

/**
 * Admin panel, step 1 (14.11.2026) — inputs of the back-office Server Actions and the users-list
 * filters. Team roles (`staff_roles.role`: admin | manager | moderator, 09.12.2026) and what each
 * may do: `lib/admin/permissions.ts`.
 */

/** Rows per page offered on every admin list (the pager's select). */
export const ADMIN_PER_PAGE_OPTIONS = [25, 50, 100] as const;
export const ADMIN_DEFAULT_PER_PAGE = 50;
/** Most rows one export file holds. */
export const ADMIN_EXPORT_LIMIT = 5000;

/**
 * `page` / `perPage` of every admin list URL. A hand-edited value degrades to the default
 * (page 1, 50 per page) instead of an error page.
 */
export const adminPagingSchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).catch(1),
  perPage: z.coerce
    .number()
    .refine((value) => (ADMIN_PER_PAGE_OPTIONS as readonly number[]).includes(value))
    .catch(ADMIN_DEFAULT_PER_PAGE),
});

/** Optional free-text search box. */
const searchText = z.string().trim().max(120).optional().catch(undefined);

const userId = z.string().uuid();

/** A yes/no switch on one user: verified, published, photo waiver. */
export const adminUserFlagSchema = z.object({
  userId,
  value: z.boolean(),
});
export type AdminUserFlagInput = z.infer<typeof adminUserFlagSchema>;

/** Block / unblock; blocking may come with a letter to the person, unblocking never does. */
export const adminBlockUserSchema = adminUserFlagSchema
  .extend({ letter: letterSchema.optional() })
  .refine((input) => input.value || !input.letter, { path: ['letter'] });
export type AdminBlockUserInput = z.infer<typeof adminBlockUserSchema>;

/** Staff decision on a member's own "Other" industry text. */
export const adminIndustryCustomSchema = z.object({
  userId,
  status: z.enum(['approved', 'rejected']),
});
export type AdminIndustryCustomInput = z.infer<typeof adminIndustryCustomSchema>;

/** Catalog review of a profile (`profiles.catalog_status`; moderation before the catalog). */
export const CATALOG_REVIEW_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type CatalogReviewStatus = (typeof CATALOG_REVIEW_STATUSES)[number];

/**
 * Approve / reject a profile for the catalog. A rejection needs the note — what to change, shown
 * in the person's account — and the letter they get (15.12.2026).
 */
export const adminReviewProfileSchema = z.discriminatedUnion('decision', [
  z.object({ userId, decision: z.literal('approved') }),
  z.object({
    userId,
    decision: z.literal('rejected'),
    note: letterNoteSchema,
    letter: changesLetterSchema,
  }),
]);
export type AdminReviewProfileInput = z.infer<typeof adminReviewProfileSchema>;

/** Give someone a team role, or take it away (`null`). Only an admin may. */
export const adminSetRoleSchema = z.object({
  userId,
  role: staffRoleSchema.nullable(),
});
export type AdminSetRoleInput = z.infer<typeof adminSetRoleSchema>;

/** Most people pinned to the front of one catalog list (`admin_set_catalog_pins`). */
export const CATALOG_PINS_MAX = 24;
export const adminCatalogPinsSchema = z.object({
  kind: z.enum(['mindsetter', 'member']),
  ids: z
    .array(userId)
    .max(CATALOG_PINS_MAX)
    .refine((ids) => new Set(ids).size === ids.length, 'Each person can be pinned once.'),
});
export type AdminCatalogPinsInput = z.infer<typeof adminCatalogPinsSchema>;

export const AMBASSADOR_STATUSES = ['new', 'reviewed', 'approved', 'rejected'] as const;
export type AmbassadorStatus = (typeof AMBASSADOR_STATUSES)[number];

/** The letter belongs to a decision (approved / rejected); other moves send nothing. */
export const adminAmbassadorStatusSchema = z
  .object({
    applicationId: z.string().uuid(),
    status: z.enum(AMBASSADOR_STATUSES),
    letter: letterSchema.optional(),
  })
  .refine((input) => !input.letter || input.status === 'approved' || input.status === 'rejected', {
    path: ['letter'],
  });
export type AdminAmbassadorStatusInput = z.infer<typeof adminAmbassadorStatusSchema>;

/** "Didn't find what you're looking for?" requests from the catalog (`catalog_requests`). */
export const CATALOG_REQUEST_STATUSES = ['new', 'in_progress', 'done'] as const;
export type CatalogRequestStatus = (typeof CATALOG_REQUEST_STATUSES)[number];

export const adminCatalogRequestStatusSchema = z.object({
  requestId: z.string().uuid(),
  status: z.enum(CATALOG_REQUEST_STATUSES),
});
export type AdminCatalogRequestStatusInput = z.infer<typeof adminCatalogRequestStatusSchema>;

const yesNo = z.enum(['yes', 'no']);

/**
 * `/admin/users` query string. Every field `.catch(undefined)`, so a hand-edited or stale URL
 * degrades to "no filter" instead of an error page.
 */
export const adminUsersFilterSchema = adminPagingSchema.extend({
  q: searchText,
  type: z.enum(['member', 'mindsetter']).optional().catch(undefined),
  verification: z
    .enum(['unverified', 'pending', 'verified', 'rejected'])
    .optional()
    .catch(undefined),
  published: yesNo.optional().catch(undefined),
  blocked: yesNo.optional().catch(undefined),
  /** `pending` = only people whose own "Other" industry waits for review. */
  industry: z.enum(['pending']).optional().catch(undefined),
  /** Catalog review status; `pending` = waiting AND profile complete (the review queue). */
  review: z.enum(CATALOG_REVIEW_STATUSES).optional().catch(undefined),
});
export type AdminUsersFilter = z.infer<typeof adminUsersFilterSchema>;

/** `/admin/ambassadors`: status tab + search + applicant type. */
export const adminAmbassadorsFilterSchema = adminPagingSchema.extend({
  q: searchText,
  status: z.enum(AMBASSADOR_STATUSES).optional().catch(undefined),
  type: z.enum(['guest', 'member', 'mindsetter']).optional().catch(undefined),
});
export type AdminAmbassadorsFilter = z.infer<typeof adminAmbassadorsFilterSchema>;

/** `/admin/requests`: status tab + search + sender + language. */
export const adminRequestsFilterSchema = adminPagingSchema.extend({
  q: searchText,
  status: z.enum(CATALOG_REQUEST_STATUSES).optional().catch(undefined),
  sender: z.enum(['guest', 'account']).optional().catch(undefined),
  lang: z.enum(['en', 'es']).optional().catch(undefined),
});
export type AdminRequestsFilter = z.infer<typeof adminRequestsFilterSchema>;

/** `/admin/contacts`: which list + search + the list's own filter. */
export const CONTACT_TABS = ['leads', 'newsletter', 'waitlist'] as const;
export type ContactTab = (typeof CONTACT_TABS)[number];
/** Where a lead got to in registration (19.11.2026; worked out live by `staff_list_leads`). */
export const LEAD_STATUSES = ['no_account', 'unconfirmed', 'confirmed', 'completed'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export const adminContactsFilterSchema = adminPagingSchema.extend({
  list: z.enum(CONTACT_TABS).catch('leads'),
  q: searchText,
  status: z.enum(LEAD_STATUSES).optional().catch(undefined),
  lang: z.enum(['en', 'es']).optional().catch(undefined),
});
export type AdminContactsFilter = z.infer<typeof adminContactsFilterSchema>;

/**
 * Activity-log filter groups -> the `staff_audit_log.action` values in each (written by the DB
 * triggers and `admin_set_role()`; `messages/en.json` -> `admin.audit.actions` labels each one).
 */
export const AUDIT_ACTION_GROUPS = {
  moderation: [
    'user.verify',
    'user.unverify',
    'user.publish',
    'user.unpublish',
    'user.block',
    'user.unblock',
    'user.photo_waive',
    'user.photo_require',
    'user.industry_approve',
    'user.industry_reject',
    'user.catalog_approve',
    'user.catalog_reject',
  ],
  profile: ['user.profile_edit'],
  home: ['home.edit', 'catalog.pins'],
  roles: ['user.admin_grant', 'user.admin_revoke', 'user.role_set', 'user.role_remove'],
  ambassador: ['ambassador.status'],
  request: ['catalog_request.status'],
  sessions: ['session.cancel', 'session.report_resolve'],
  reviews: ['review.hide', 'review.unhide'],
} as const;
export type AuditActionGroup = keyof typeof AUDIT_ACTION_GROUPS;
export const AUDIT_GROUPS = Object.keys(AUDIT_ACTION_GROUPS) as AuditActionGroup[];

/** `/admin/audit`: action group, acting admin, person search. */
export const adminAuditFilterSchema = adminPagingSchema.extend({
  q: searchText,
  group: z
    .enum(Object.keys(AUDIT_ACTION_GROUPS) as [AuditActionGroup, ...AuditActionGroup[]])
    .optional()
    .catch(undefined),
  actor: z.string().uuid().optional().catch(undefined),
});
export type AdminAuditFilter = z.infer<typeof adminAuditFilterSchema>;

/** Lists the CSV / Excel export knows (`/api/admin/export/[list]`). */
export const CONTACT_LISTS = [
  'leads',
  'newsletter',
  'waitlist',
  'ambassadors',
  'requests',
  'sessions',
  'reviews',
] as const;
export type ContactList = (typeof CONTACT_LISTS)[number];
export const contactListSchema = z.enum(CONTACT_LISTS);
