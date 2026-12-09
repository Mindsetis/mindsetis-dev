/**
 * Team roles and what each may do in the admin panel (09.12.2026, after the 19.11 call: "add some
 * standard roles"). The SAME matrix lives in the database as `staff_can(uid, perm)` (migration
 * `20261209100000_staff_roles_catalog_moderation_order.sql`) — every admin database function and
 * policy checks it there, so this copy only decides what the UI shows and which Server Actions
 * refuse early. Change both together.
 *
 * - **Admin** — everything, including the team (who has which role).
 * - **Manager** — day-to-day work: people (edit, verify, block, catalog review), sessions,
 *   requests, contacts and exports, the home page and the catalog order, the activity log. Not the
 *   team.
 * - **Moderator** — reviewing people and content: the catalog review (approve / reject), reports
 *   and reviews; can look at people and sessions. No personal-data lists, exports, editing or site
 *   settings.
 */
import { type StaffRole, staffRoleSchema } from '@/lib/validation/roles';

export type { StaffRole };
export const STAFF_ROLES = staffRoleSchema.options;

export const STAFF_PERMISSIONS = {
  'admin.access': ['admin', 'manager', 'moderator'],
  'users.view': ['admin', 'manager', 'moderator'],
  'users.moderate': ['admin', 'manager', 'moderator'],
  'sessions.view': ['admin', 'manager', 'moderator'],
  'reports.resolve': ['admin', 'manager', 'moderator'],
  'reviews.moderate': ['admin', 'manager', 'moderator'],
  'users.manage': ['admin', 'manager'],
  'users.export': ['admin', 'manager'],
  'sessions.manage': ['admin', 'manager'],
  'requests.manage': ['admin', 'manager'],
  'contacts.view': ['admin', 'manager'],
  'site.edit': ['admin', 'manager'],
  'audit.view': ['admin', 'manager'],
  'team.manage': ['admin'],
} as const satisfies Record<string, readonly StaffRole[]>;

export type StaffPermission = keyof typeof STAFF_PERMISSIONS;

export function isStaffRole(value: unknown): value is StaffRole {
  return typeof value === 'string' && (STAFF_ROLES as readonly string[]).includes(value);
}

/** Does this role (or no role) have the permission? */
export function staffCan(role: string | null | undefined, permission: StaffPermission): boolean {
  return isStaffRole(role) && (STAFF_PERMISSIONS[permission] as readonly string[]).includes(role);
}

/** Roles that can act on a permission — e.g. who gets the "new report" notification. */
export function rolesWith(permission: StaffPermission): StaffRole[] {
  return [...STAFF_PERMISSIONS[permission]];
}
