import 'server-only';

import { getViewerRole, requireAdminPermission } from '@/lib/admin/access';
import { staffCan } from '@/lib/admin/permissions';
import {
  type PagedResult,
  pagedResult,
  pageRange,
  searchFilters,
  wholePattern,
} from '@/lib/admin/search';
import { countOpenSessionReports } from '@/lib/admin/sessions-queries';
import { sanitizeHomeBlocks } from '@/lib/home-content/sanitize';
import { createClient } from '@/lib/supabase/server';
import type { Database } from '@/lib/supabase/types.gen';
import {
  ADMIN_EXPORT_LIMIT,
  type AdminAmbassadorsFilter,
  adminAmbassadorsFilterSchema,
  type AdminAuditFilter,
  type AdminContactsFilter,
  adminContactsFilterSchema,
  type AdminRequestsFilter,
  adminRequestsFilterSchema,
  type AdminUsersFilter,
  AMBASSADOR_STATUSES,
  type AmbassadorStatus,
  AUDIT_ACTION_GROUPS,
  CATALOG_REQUEST_STATUSES,
  type CatalogRequestStatus,
  type ContactList,
  type ContactTab,
  type LeadStatus,
} from '@/lib/validation/admin';

/**
 * Back-office reads (admin panel step 1, 14.11.2026; team roles since 09.12.2026). Everything
 * goes through the CALLER's session: RLS (`staff_can`) lets each team role read what its
 * permission covers, and `staff_list_users()` (SECURITY DEFINER, `users.view`) adds the email and
 * last sign-in from `auth.users`. No service role here.
 *
 * Every reader starts with `requireAdminPermission(<permission>)` (404 without it): the admin
 * layout only checks "is on the team", and a layout is not guaranteed to re-run for every page
 * request under it, so each reader checks the permission it needs itself (one role lookup per
 * request).
 */

export type AdminUserRow = Database['public']['Functions']['staff_list_users']['Returns'][number];
type LeadRow = Database['public']['Functions']['staff_list_leads']['Returns'][number];

export async function listAdminUsers(filter: AdminUsersFilter): Promise<PagedResult<AdminUserRow>> {
  await requireAdminPermission('users.view');
  const supabase = await createClient();
  const { perPage } = filter;
  const run = (page: number) =>
    supabase.rpc('staff_list_users', {
      p_search: filter.q || undefined,
      p_account_type: filter.type,
      p_verification: filter.verification,
      p_published: filter.published ? filter.published === 'yes' : undefined,
      p_blocked: filter.blocked ? filter.blocked === 'yes' : undefined,
      p_industry_pending: filter.industry === 'pending' ? true : undefined,
      p_catalog_status: filter.review,
      p_limit: perPage,
      p_offset: (page - 1) * perPage,
    });
  let page = filter.page;
  let { data, error } = await run(page);
  // A page past the end (an old link) shows the first page instead of "no users".
  if (!error && page > 1 && (data ?? []).length === 0) {
    page = 1;
    ({ data, error } = await run(1));
  }
  if (error) {
    console.error('[admin] staff_list_users failed:', error.message);
    return pagedResult([], 0, page, perPage);
  }
  const rows = data ?? [];
  return pagedResult(rows, Number(rows[0]?.total_count ?? 0), page, perPage);
}

export type AdminUserDetail = AdminUserRow & {
  /** Last catalog decision: when, by whom (a readable label), and the note a rejection carried. */
  catalogReviewedAt: string | null;
  catalogReviewedBy: string | null;
  catalogReviewNote: string | null;
  industries: string[];
  languages: string[];
  city: string | null;
  country: string | null;
  bio: string | null;
  hasMindsetterPage: boolean;
};

export async function getAdminUser(id: string): Promise<AdminUserDetail | null> {
  await requireAdminPermission('users.view');
  const supabase = await createClient();
  const [{ data: rows, error }, { data: profile }, { data: mindsetter }, { data: review }] =
    await Promise.all([
      supabase.rpc('staff_list_users', { p_user_id: id, p_limit: 1 }),
      supabase
        .from('profiles')
        .select('industries, languages, city, country, bio')
        .eq('id', id)
        .maybeSingle(),
      supabase.from('mindsetter_profiles').select('id').eq('id', id).maybeSingle(),
      // The team's last catalog decision lives in its own staff-only table (09.12.2026): the
      // note and the reviewer are never readable by other members.
      supabase
        .from('profile_catalog_reviews')
        .select('reviewed_at, reviewed_by, note')
        .eq('profile_id', id)
        .maybeSingle(),
    ]);
  if (error) console.error('[admin] staff_list_users (one) failed:', error.message);
  const row = rows?.[0];
  if (!row) return null;
  let reviewedBy: string | null = null;
  if (review?.reviewed_by) {
    const { data: reviewer } = await supabase
      .from('profiles')
      .select('username, full_name, last_name')
      .eq('id', review.reviewed_by)
      .maybeSingle();
    reviewedBy = reviewer ? profileLabel(reviewer) : null;
  }
  return {
    ...row,
    catalogReviewedAt: review?.reviewed_at ?? null,
    catalogReviewedBy: reviewedBy,
    catalogReviewNote: review?.note ?? null,
    industries: profile?.industries ?? [],
    languages: profile?.languages ?? [],
    city: profile?.city ?? null,
    country: profile?.country ?? null,
    bio: profile?.bio ?? null,
    hasMindsetterPage: Boolean(mindsetter),
  };
}

export type AdminOverview = {
  members: number;
  mindsetters: number;
  newThisWeek: number;
  verified: number;
  unpublishedMindsetters: number;
  blocked: number;
  pendingIndustries: number;
  pendingCatalogReview: number;
  newAmbassadorApplications: number;
  newCatalogRequests: number;
  newsletter: number;
  leads: number;
  waitlist: number;
};

type CountResult = { count: number | null; error: { message: string } | null };

/**
 * Runs a count only when the viewer's role may read it; otherwise 0 without touching the table
 * or function (a role that can't use it would get an empty RLS result or a 42501 anyway).
 */
async function countIf(
  allowed: boolean,
  label: string,
  run: () => PromiseLike<CountResult>,
): Promise<number> {
  if (!allowed) return 0;
  const result = await run();
  if (result.error) console.error(`[admin] ${label} count failed:`, result.error.message);
  return result.count ?? 0;
}

/** Profiles waiting for the catalog review (`staff_catalog_pending_count`; needs users.view). */
async function countPendingCatalogReview(supabase: Supabase): Promise<number> {
  const { data, error } = await supabase.rpc('staff_catalog_pending_count');
  if (error) {
    console.error('[admin] pending catalog review count failed:', error.message);
    return 0;
  }
  return Number(data ?? 0);
}

/** Numbers of the overview; what the viewer's team role can't read is left at 0. */
export async function getAdminOverview(): Promise<AdminOverview> {
  const role = await requireAdminPermission('admin.access');
  const can = (permission: Parameters<typeof staffCan>[1]) => staffCan(role, permission);
  const supabase = await createClient();
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const head = { count: 'exact' as const, head: true };
  const users = can('users.view');
  const contacts = can('contacts.view');
  const requests = can('requests.manage');
  const [
    members,
    mindsetters,
    newThisWeek,
    verified,
    unpublished,
    blocked,
    pendingIndustries,
    pendingCatalogReview,
    ambassadors,
    newsletter,
    leads,
    waitlist,
    catalogRequests,
  ] = await Promise.all([
    countIf(users, 'members', () =>
      supabase.from('profiles').select('id', head).eq('account_type', 'member'),
    ),
    countIf(users, 'mindsetters', () =>
      supabase.from('profiles').select('id', head).eq('account_type', 'mindsetter'),
    ),
    countIf(users, 'new users', () =>
      supabase.from('profiles').select('id', head).gte('created_at', weekAgo),
    ),
    countIf(users, 'verified', () =>
      supabase.from('profiles').select('id', head).eq('verification_status', 'verified'),
    ),
    countIf(users, 'unpublished', () =>
      supabase.from('mindsetter_profiles').select('id', head).eq('is_public', false),
    ),
    countIf(users, 'blocked', () =>
      supabase.from('profiles').select('id', head).eq('is_blocked', true),
    ),
    countIf(users, 'pending industries', () =>
      supabase
        .from('profiles')
        .select('id', head)
        .eq('industry_custom_status', 'pending')
        .not('industry_custom', 'is', null),
    ),
    users ? countPendingCatalogReview(supabase) : Promise.resolve(0),
    countIf(requests, 'ambassadors', () =>
      supabase.from('ambassador_applications').select('id', head).eq('status', 'new'),
    ),
    countIf(contacts, 'newsletter', () => supabase.from('newsletter_emails').select('id', head)),
    countIf(contacts, 'leads', () => supabase.from('leads').select('id', head)),
    countIf(contacts, 'waitlist', () => supabase.from('homepage_waitlist').select('id', head)),
    countIf(requests, 'catalog requests', () =>
      supabase.from('catalog_requests').select('id', head).eq('status', 'new'),
    ),
  ]);
  return {
    members,
    mindsetters,
    newThisWeek,
    verified,
    unpublishedMindsetters: unpublished,
    blocked,
    pendingIndustries,
    pendingCatalogReview,
    newAmbassadorApplications: ambassadors,
    newCatalogRequests: catalogRequests,
    newsletter,
    leads,
    waitlist,
  };
}

/**
 * Counts shown on the admin menu: things waiting for a decision. Only what the viewer's team role
 * can open is counted (the rest stays 0 and is not queried).
 */
export async function getAdminNavBadges(): Promise<{
  users: number;
  review: number;
  ambassadors: number;
  requests: number;
  reports: number;
}> {
  const role = await getViewerRole();
  const can = (permission: Parameters<typeof staffCan>[1]) => staffCan(role, permission);
  const supabase = await createClient();
  const head = { count: 'exact' as const, head: true };
  const users = can('users.view');
  const requests = can('requests.manage');
  const [pendingIndustries, review, newApplications, newRequests, openReports] = await Promise.all([
    countIf(users, 'nav industries', () =>
      supabase
        .from('profiles')
        .select('id', head)
        .eq('industry_custom_status', 'pending')
        .not('industry_custom', 'is', null),
    ),
    users ? countPendingCatalogReview(supabase) : Promise.resolve(0),
    countIf(requests, 'nav ambassadors', () =>
      supabase.from('ambassador_applications').select('id', head).eq('status', 'new'),
    ),
    countIf(requests, 'nav requests', () =>
      supabase.from('catalog_requests').select('id', head).eq('status', 'new'),
    ),
    can('sessions.view') ? countOpenSessionReports() : Promise.resolve(0),
  ]);
  return {
    users: pendingIndustries,
    review,
    ambassadors: newApplications,
    requests: newRequests,
    reports: openReports,
  };
}

type Supabase = Awaited<ReturnType<typeof createClient>>;

/** How a list is cut: one page of the UI, or the first `limit` rows (exports). */
export type AdminPaging = { page: number; perPage: number } | { limit: number };

/** PostgREST's default "max rows": one request never returns more than this. */
const MAX_ROWS_PER_REQUEST = 1000;

type RowsResponse<T> = {
  data: T[] | null;
  error: { message: string } | null;
  count: number | null;
};

type ReadRows<T> = {
  rows: T[];
  count: number;
  page: number;
  perPage: number;
  error: string | null;
};

/**
 * Runs a list query (`run(from, to)` builds it with `.range(from, to)` and `count: 'exact'`):
 * - one UI page; a page past the end (an old link — PostgREST answers it with 416 or no rows)
 *   falls back to page 1 instead of an empty list (code review 19.11.2026);
 * - for exports (`{ limit }`), in chunks of 1000 rows, since the API's default row cap would
 *   otherwise cut a 5000-row file at 1000 without saying so.
 */
async function readRows<T>(
  paging: AdminPaging,
  run: (from: number, to: number) => PromiseLike<RowsResponse<T>>,
): Promise<ReadRows<T>> {
  if ('limit' in paging) {
    const rows: T[] = [];
    let count = 0;
    for (let from = 0; from < paging.limit; from += MAX_ROWS_PER_REQUEST) {
      const to = Math.min(from + MAX_ROWS_PER_REQUEST, paging.limit) - 1;
      const result = await run(from, to);
      if (result.error) {
        return { rows: [], count: 0, page: 1, perPage: paging.limit, error: result.error.message };
      }
      const chunk = result.data ?? [];
      rows.push(...chunk);
      count = result.count ?? rows.length;
      if (chunk.length < to - from + 1) break;
    }
    return { rows, count, page: 1, perPage: paging.limit, error: null };
  }

  const { perPage } = paging;
  let page = paging.page;
  let result = await run(...pageRange(page, perPage));
  if (page > 1 && (result.error || (result.data ?? []).length === 0)) {
    page = 1;
    result = await run(...pageRange(1, perPage));
  }
  if (result.error) return { rows: [], count: 0, page, perPage, error: result.error.message };
  return { rows: result.data ?? [], count: result.count ?? 0, page, perPage, error: null };
}

export type AdminAuditEntry = {
  id: string;
  action: string;
  createdAt: string;
  actorName: string;
  targetUserId: string | null;
  targetName: string | null;
  targetRef: string | null;
  details: Record<string, unknown>;
};

const AUDIT_COLUMNS = 'id, action, created_at, actor_id, target_user_id, target_ref, details';

type AuditRow = {
  id: string;
  action: string;
  created_at: string;
  actor_id: string | null;
  target_user_id: string | null;
  target_ref: string | null;
  details: unknown;
};

function profileLabel(p: {
  username: string;
  full_name: string | null;
  last_name: string | null;
}): string {
  const full = [p.full_name, p.last_name].filter(Boolean).join(' ').trim();
  return full ? `${full} (@${p.username})` : `@${p.username}`;
}

/** Audit rows -> entries with the actor's and target's names looked up in one query. */
async function hydrateAudit(supabase: Supabase, data: AuditRow[]): Promise<AdminAuditEntry[]> {
  const ids = [
    ...new Set(data.flatMap((row) => [row.actor_id, row.target_user_id]).filter(Boolean)),
  ] as string[];
  const names = new Map<string, string>();
  if (ids.length > 0) {
    const { data: people } = await supabase
      .from('profiles')
      .select('id, username, full_name, last_name')
      .in('id', ids);
    for (const p of people ?? []) names.set(p.id, profileLabel(p));
  }
  return data.map((row) => ({
    id: row.id,
    action: row.action,
    createdAt: row.created_at,
    actorName: row.actor_id ? (names.get(row.actor_id) ?? '—') : '—',
    targetUserId: row.target_user_id,
    targetName: row.target_user_id ? (names.get(row.target_user_id) ?? null) : null,
    targetRef: row.target_ref,
    details: (row.details as Record<string, unknown> | null) ?? {},
  }));
}

/** Newest first; `targetUserId` narrows to one person's history (the user card, the overview). */
export async function listAuditEntries({
  targetUserId,
  limit = 100,
}: { targetUserId?: string; limit?: number } = {}): Promise<AdminAuditEntry[]> {
  // Shown on the overview and the user card, which every team role opens: no log without
  // `audit.view` (RLS would return nothing anyway) instead of a 404.
  if (!staffCan(await getViewerRole(), 'audit.view')) return [];
  const supabase = await createClient();
  let query = supabase
    .from('staff_audit_log')
    .select(AUDIT_COLUMNS)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (targetUserId) query = query.eq('target_user_id', targetUserId);
  const { data, error } = await query;
  if (error) {
    console.error('[admin] audit read failed:', error.message);
    return [];
  }
  return hydrateAudit(supabase, data ?? []);
}

/** Ids of the people whose name / @username / email / company match `q` (`staff_list_users`). */
async function findProfileIds(supabase: Supabase, q: string): Promise<string[]> {
  const { data, error } = await supabase.rpc('staff_list_users', { p_search: q, p_limit: 200 });
  if (error) {
    console.error('[admin] audit person search failed:', error.message);
    return [];
  }
  return ((data ?? []) as AdminUserRow[]).map((row) => row.id);
}

/**
 * The activity log, one page at a time. `q` matches the acting admin or the target person (by
 * name / @username / email), and the email stored in the details of ambassador / catalog-request
 * entries.
 */
export async function listAuditPage(
  filter: AdminAuditFilter,
): Promise<PagedResult<AdminAuditEntry>> {
  await requireAdminPermission('audit.view');
  const supabase = await createClient();
  const clauses: string[] = [];
  if (filter.q) {
    const ids = await findProfileIds(supabase, filter.q);
    if (ids.length > 0) {
      // Ids are uuids from the database, so they can't break the filter syntax.
      clauses.push(`actor_id.in.(${ids.join(',')})`, `target_user_id.in.(${ids.join(',')})`);
    }
    const pattern = wholePattern(filter.q);
    if (pattern) clauses.push(`details->>email.ilike.${pattern}`);
  }
  const { rows, count, page, perPage, error } = await readRows(filter, (from, to) => {
    let query = supabase
      .from('staff_audit_log')
      .select(AUDIT_COLUMNS, { count: 'exact' })
      .order('created_at', { ascending: false })
      .order('id')
      .range(from, to);
    if (filter.group) query = query.in('action', [...AUDIT_ACTION_GROUPS[filter.group]]);
    if (filter.actor) query = query.eq('actor_id', filter.actor);
    if (clauses.length > 0) query = query.or(clauses.join(','));
    return query;
  });
  if (error) console.error('[admin] audit page read failed:', error);
  return pagedResult(await hydrateAudit(supabase, rows), count, page, perPage);
}

/** The people who appear as the acting admin in the log (for the filter select). */
export async function listAuditActors(): Promise<{ id: string; name: string }[]> {
  await requireAdminPermission('audit.view');
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('staff_audit_log')
    .select('actor_id')
    .not('actor_id', 'is', null)
    .order('created_at', { ascending: false })
    .limit(2000);
  if (error) {
    console.error('[admin] audit actors read failed:', error.message);
    return [];
  }
  const ids = [...new Set((data ?? []).map((row) => row.actor_id).filter(Boolean))] as string[];
  if (ids.length === 0) return [];
  const { data: people } = await supabase
    .from('profiles')
    .select('id, username, full_name, last_name')
    .in('id', ids);
  return (people ?? [])
    .map((p) => ({ id: p.id, name: profileLabel(p) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export type AmbassadorApplicationRow = {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  applicantType: string;
  status: AmbassadorStatus;
  eventExperience: string | null;
  communities: string | null;
  communitiesFeedback: string | null;
  userId: string | null;
  createdAt: string;
};

export async function listAmbassadorApplications(
  filter: AdminAmbassadorsFilter,
  paging: AdminPaging,
): Promise<PagedResult<AmbassadorApplicationRow>> {
  await requireAdminPermission('requests.manage');
  const supabase = await createClient();
  const {
    rows: data,
    count,
    page,
    perPage,
    error,
  } = await readRows(paging, (from, to) => {
    let query = supabase
      .from('ambassador_applications')
      .select(
        'id, first_name, last_name, email, applicant_type, status, event_experience, communities, communities_feedback, user_id, created_at',
        { count: 'exact' },
      )
      .order('created_at', { ascending: false })
      .order('id')
      .range(from, to);
    for (const f of searchFilters(['first_name', 'last_name', 'email'], filter.q)) {
      query = query.or(f);
    }
    if (filter.type) query = query.eq('applicant_type', filter.type);
    if (filter.status) query = query.eq('status', filter.status);
    return query;
  });
  if (error) console.error('[admin] ambassador applications read failed:', error);
  const rows = data.map((row) => ({
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    applicantType: row.applicant_type,
    status: row.status as AmbassadorStatus,
    eventExperience: row.event_experience,
    communities: row.communities,
    communitiesFeedback: row.communities_feedback,
    userId: row.user_id,
    createdAt: row.created_at,
  }));
  return pagedResult(rows, count, page, perPage);
}

/** Tab counts: every status for the current search / type (head queries, no rows loaded). */
export async function countAmbassadorStatuses(
  filter: AdminAmbassadorsFilter,
): Promise<Record<AmbassadorStatus | 'all', number>> {
  await requireAdminPermission('requests.manage');
  const supabase = await createClient();
  const counts = await Promise.all(
    AMBASSADOR_STATUSES.map(async (status) => {
      let query = supabase
        .from('ambassador_applications')
        .select('id', { count: 'exact', head: true })
        .eq('status', status);
      for (const f of searchFilters(['first_name', 'last_name', 'email'], filter.q)) {
        query = query.or(f);
      }
      if (filter.type) query = query.eq('applicant_type', filter.type);
      const { count, error } = await query;
      if (error) console.error('[admin] ambassador count failed:', error.message);
      return [status, count ?? 0] as const;
    }),
  );
  const result = Object.fromEntries(counts) as Record<AmbassadorStatus, number>;
  return { ...result, all: counts.reduce((sum, [, n]) => sum + n, 0) };
}

export type CatalogRequestRow = {
  id: string;
  request: string;
  email: string;
  socialProfile: string | null;
  catalogContext: string | null;
  locale: string;
  status: CatalogRequestStatus;
  userId: string | null;
  createdAt: string;
};

/** "Didn't find what you're looking for?" requests from the catalog, newest first. */
export async function listCatalogRequests(
  filter: AdminRequestsFilter,
  paging: AdminPaging,
): Promise<PagedResult<CatalogRequestRow>> {
  await requireAdminPermission('requests.manage');
  const supabase = await createClient();
  const {
    rows: data,
    count,
    page,
    perPage,
    error,
  } = await readRows(paging, (from, to) => {
    let query = supabase
      .from('catalog_requests')
      .select(
        'id, request, email, social_profile, catalog_context, locale, status, user_id, created_at',
        { count: 'exact' },
      )
      .order('created_at', { ascending: false })
      .order('id')
      .range(from, to);
    for (const f of searchFilters(['request', 'email'], filter.q)) query = query.or(f);
    if (filter.sender === 'guest') query = query.is('user_id', null);
    if (filter.sender === 'account') query = query.not('user_id', 'is', null);
    if (filter.lang) query = query.eq('locale', filter.lang);
    if (filter.status) query = query.eq('status', filter.status);
    return query;
  });
  if (error) console.error('[admin] catalog requests read failed:', error);
  const rows = data.map((row) => ({
    id: row.id,
    request: row.request,
    email: row.email,
    socialProfile: row.social_profile,
    catalogContext: row.catalog_context,
    locale: row.locale,
    status: row.status as CatalogRequestStatus,
    userId: row.user_id,
    createdAt: row.created_at,
  }));
  return pagedResult(rows, count, page, perPage);
}

/** Tab counts: every status for the current search / sender / language (head queries). */
export async function countCatalogRequestStatuses(
  filter: AdminRequestsFilter,
): Promise<Record<CatalogRequestStatus | 'all', number>> {
  await requireAdminPermission('requests.manage');
  const supabase = await createClient();
  const counts = await Promise.all(
    CATALOG_REQUEST_STATUSES.map(async (status) => {
      let query = supabase
        .from('catalog_requests')
        .select('id', { count: 'exact', head: true })
        .eq('status', status);
      for (const f of searchFilters(['request', 'email'], filter.q)) query = query.or(f);
      if (filter.sender === 'guest') query = query.is('user_id', null);
      if (filter.sender === 'account') query = query.not('user_id', 'is', null);
      if (filter.lang) query = query.eq('locale', filter.lang);
      const { count, error } = await query;
      if (error) console.error('[admin] catalog request count failed:', error.message);
      return [status, count ?? 0] as const;
    }),
  );
  const result = Object.fromEntries(counts) as Record<CatalogRequestStatus, number>;
  return { ...result, all: counts.reduce((sum, [, n]) => sum + n, 0) };
}

const toText = (value: unknown) => (value === null || value === undefined ? '' : String(value));

export type ContactRows = PagedResult<Record<string, string>> & { columns: string[] };

/** Rows of one contact list (leads / newsletter / waitlist) as plain string records. */
export async function listContacts(
  filter: AdminContactsFilter,
  paging: AdminPaging,
): Promise<ContactRows> {
  await requireAdminPermission('contacts.view');
  const supabase = await createClient();
  if (filter.list === 'leads') {
    // Status per lead is worked out live from the account with the same email (19.11.2026):
    // `staff_list_leads` (admins only) reads `auth.users`, which RLS can't.
    const read = await readRows<LeadRow>(paging, async (from, to) => {
      const { data, error } = await supabase.rpc('staff_list_leads', {
        p_search: filter.q || undefined,
        p_status: filter.status,
        p_limit: to - from + 1,
        p_offset: from,
      });
      return { data, error, count: data?.[0] ? Number(data[0].total_count) : 0 };
    });
    if (read.error) console.error('[admin] leads read failed:', read.error);
    return {
      ...pagedResult(
        read.rows.map((r) => ({
          email: r.email,
          status: r.status,
          created_at: toText(r.created_at),
          signed_up_at: toText(r.signed_up_at),
          user_id: toText(r.user_id),
        })),
        read.count,
        read.page,
        read.perPage,
      ),
      columns: ['email', 'status', 'created_at', 'signed_up_at'],
    };
  }
  if (filter.list === 'newsletter') {
    const read = await readRows(paging, (from, to) => {
      let query = supabase
        .from('newsletter_emails')
        .select('email, locale, created_at', { count: 'exact' })
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to);
      for (const f of searchFilters(['email'], filter.q)) query = query.or(f);
      if (filter.lang) query = query.eq('locale', filter.lang);
      return query;
    });
    if (read.error) console.error('[admin] newsletter read failed:', read.error);
    return {
      ...pagedResult(
        read.rows.map((r) => ({
          email: r.email,
          locale: toText(r.locale),
          created_at: toText(r.created_at),
        })),
        read.count,
        read.page,
        read.perPage,
      ),
      columns: ['email', 'locale', 'created_at'],
    };
  }
  const read = await readRows(paging, (from, to) => {
    let query = supabase
      .from('homepage_waitlist')
      .select('first_name, email, social_link, created_at', { count: 'exact' })
      .order('created_at', { ascending: false })
      .order('id')
      .range(from, to);
    for (const f of searchFilters(['email', 'first_name'], filter.q)) query = query.or(f);
    return query;
  });
  if (read.error) console.error('[admin] waitlist read failed:', read.error);
  return {
    ...pagedResult(
      read.rows.map((r) => ({
        first_name: toText(r.first_name),
        email: r.email,
        social_link: toText(r.social_link),
        created_at: toText(r.created_at),
      })),
      read.count,
      read.page,
      read.perPage,
    ),
    columns: ['first_name', 'email', 'social_link', 'created_at'],
  };
}

/** Unfiltered size of each contact list, for the tabs. */
export async function countContactLists(): Promise<Record<ContactTab, number>> {
  await requireAdminPermission('contacts.view');
  const supabase = await createClient();
  const head = { count: 'exact' as const, head: true };
  const [leads, newsletter, waitlist] = await Promise.all([
    supabase.from('leads').select('id', head),
    supabase.from('newsletter_emails').select('id', head),
    supabase.from('homepage_waitlist').select('id', head),
  ]);
  return {
    leads: leads.count ?? 0,
    newsletter: newsletter.count ?? 0,
    waitlist: waitlist.count ?? 0,
  };
}

/**
 * Rows of any exportable list as plain strings (CSV / Excel share this), honouring the same
 * search / filter params as the list's page (no paging: the first 5000 matches).
 */
export async function listExportRows(
  list: ContactList,
  params: Record<string, string | undefined>,
): Promise<{ columns: string[]; rows: Record<string, string>[] }> {
  await requireAdminPermission('users.export');
  const paging = { limit: ADMIN_EXPORT_LIMIT };

  if (list === 'requests') {
    const { rows } = await listCatalogRequests(adminRequestsFilterSchema.parse(params), paging);
    return {
      columns: [
        'request',
        'email',
        'social_profile',
        'catalog_view',
        'locale',
        'status',
        'created_at',
      ],
      rows: rows.map((r) => ({
        request: r.request,
        email: r.email,
        social_profile: toText(r.socialProfile),
        catalog_view: toText(r.catalogContext),
        locale: r.locale,
        status: r.status,
        created_at: r.createdAt,
      })),
    };
  }
  if (list === 'ambassadors') {
    const { rows } = await listAmbassadorApplications(
      adminAmbassadorsFilterSchema.parse(params),
      paging,
    );
    return {
      columns: [
        'first_name',
        'last_name',
        'email',
        'applicant_type',
        'status',
        'event_experience',
        'communities',
        'communities_feedback',
        'created_at',
      ],
      rows: rows.map((a) => ({
        first_name: a.firstName,
        last_name: a.lastName,
        email: a.email,
        applicant_type: a.applicantType,
        status: a.status,
        event_experience: toText(a.eventExperience),
        communities: toText(a.communities),
        communities_feedback: toText(a.communitiesFeedback),
        created_at: a.createdAt,
      })),
    };
  }
  const { columns, rows } = await listContacts(
    adminContactsFilterSchema.parse({ ...params, list }),
    paging,
  );
  if (list === 'leads') {
    // The file carries readable status words, not the codes.
    return {
      columns,
      rows: rows.map((row) => ({
        ...row,
        status: LEAD_STATUS_EXPORT[row.status as LeadStatus] ?? row.status ?? '',
      })),
    };
  }
  return { columns, rows };
}

/** Lead statuses as written into Excel / CSV (the admin is English-only). */
const LEAD_STATUS_EXPORT: Record<LeadStatus, string> = {
  no_account: 'Email only',
  unconfirmed: 'Account created, email not confirmed',
  confirmed: 'Email confirmed, profile not finished',
  completed: 'Registration complete',
};

export type AdminHomeBlockRow = {
  block: string;
  content: Record<string, unknown>;
  updatedAt: string;
};

/** The home page's edited blocks, fresh (not the site's cached copy) — for the admin editor. */
export async function listHomeBlocksForAdmin(): Promise<Map<string, AdminHomeBlockRow>> {
  await requireAdminPermission('site.edit');
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('homepage_blocks')
    .select('block, content, updated_at');
  if (error) console.error('[admin] homepage_blocks read failed:', error.message);
  // Same re-shaping the site applies, so a malformed row can't break the editor either.
  const clean = sanitizeHomeBlocks(
    Object.fromEntries((data ?? []).map((row) => [row.block, row.content])),
  ) as Record<string, unknown>;
  return new Map(
    (data ?? []).map((row) => [
      row.block,
      {
        block: row.block,
        content: (clean[row.block] as Record<string, unknown> | undefined) ?? {},
        updatedAt: row.updated_at,
      },
    ]),
  );
}

/**
 * Profiles for the Top Mindsetters picker, in the given order, with their page's visibility —
 * a page counts as visible only when it's published AND the team didn't reject the profile in
 * the catalog review (09.12.2026), the same rule the home page itself applies.
 */
export async function listMindsetterOptions(
  ids: string[],
): Promise<
  { id: string; name: string; username: string; avatarUrl: string | null; isPublic: boolean }[]
> {
  await requireAdminPermission('site.edit');
  if (ids.length === 0) return [];
  const supabase = await createClient();
  const [{ data: rows }, { data: pages }] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, username, full_name, last_name, avatar_url, catalog_status')
      .in('id', ids),
    supabase.from('mindsetter_profiles').select('id, is_public').in('id', ids),
  ]);
  const visible = new Map((pages ?? []).map((page) => [page.id, page.is_public]));
  const byId = new Map((rows ?? []).map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    if (!row) return [];
    const name = [row.full_name, row.last_name].filter(Boolean).join(' ').trim();
    return [
      {
        id,
        name: name || `@${row.username}`,
        username: row.username,
        avatarUrl: row.avatar_url,
        isPublic: (visible.get(id) ?? false) && row.catalog_status !== 'rejected',
      },
    ];
  });
}

export type CatalogPinKind = 'mindsetter' | 'member';

export type CatalogPinPerson = {
  id: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  /** `false` = pinned but not listed right now (hidden, not approved or profile not finished). */
  inCatalog: boolean;
};

/** The people pinned to the front of the catalog's All tab for one kind, in order. */
export async function listCatalogPins(kind: CatalogPinKind): Promise<CatalogPinPerson[]> {
  await requireAdminPermission('site.edit');
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('staff_list_catalog_pins', { p_kind: kind });
  if (error) {
    console.error('[admin] catalog pins read failed:', error.message);
    return [];
  }
  const rows: Database['public']['Functions']['staff_list_catalog_pins']['Returns'] = data ?? [];
  return rows
    .slice()
    .sort((a, b) => a.position - b.position)
    .map((row) => ({
      id: row.id,
      name: [row.full_name, row.last_name].filter(Boolean).join(' ').trim() || `@${row.username}`,
      username: row.username,
      avatarUrl: row.avatar_url,
      inCatalog: row.in_catalog,
    }));
}
