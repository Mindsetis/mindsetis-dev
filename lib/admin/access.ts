import 'server-only';

import { notFound } from 'next/navigation';
import { cache } from 'react';

import { staffCan, type StaffPermission } from '@/lib/admin/permissions';
import { getStaffRole } from '@/lib/auth/guards';
import type { StaffRole } from '@/lib/validation/roles';

/**
 * Who is looking at the admin panel (team roles, 09.12.2026). The layout lets any team role in;
 * each page and each reader then checks the permission it needs (`lib/admin/permissions.ts`) and
 * 404s without it. The database checks the same permission again, so this is the early refusal.
 * One lookup per request (React `cache`).
 */
export const getViewerRole = cache(async (): Promise<StaffRole | null> => getStaffRole());

/** 404 unless the viewer's team role has `permission`; returns the role. */
export async function requireAdminPermission(permission: StaffPermission): Promise<StaffRole> {
  const role = await getViewerRole();
  if (!role || !staffCan(role, permission)) notFound();
  return role;
}
