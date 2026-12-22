import 'server-only';

import { requireAdminPermission } from '@/lib/admin/access';
import { type PagedResult, pagedResult } from '@/lib/admin/search';
import { canonicalTimeZone } from '@/lib/sessions/slots';
import { createClient } from '@/lib/supabase/server';
import type { Database } from '@/lib/supabase/types.gen';
import { ADMIN_EXPORT_LIMIT } from '@/lib/validation/admin';
import {
  type AdminReportsFilter,
  type AdminReviewsFilter,
  adminReviewsFilterSchema,
  type AdminSessionsFilter,
  adminSessionsFilterSchema,
} from '@/lib/validation/admin-sessions';

/**
 * Back-office reads for Sessions, Reports and Reviews (01.12.2026; roles 09.12.2026). Lists come from the
 * `staff_list_session*` functions (they check `staff_can('sessions.view')` themselves and read `auth.users` for the
 * e-mails); the detail page reads the tables directly — staff have SELECT policies on
 * `sessions`, `session_time_proposals`, `session_reports` and `session_reviews`. Everything runs
 * through the CALLER's session; no service role.
 */

type Fns = Database['public']['Functions'];
export type AdminSessionRow = Fns['staff_list_sessions']['Returns'][number];
export type AdminReportRow = Fns['staff_list_session_reports']['Returns'][number];
export type AdminReviewRow = Fns['staff_list_session_reviews']['Returns'][number];

export type AdminPaging = { page: number; perPage: number } | { limit: number };

/** RPC functions cap one call at 1000 rows. */
const RPC_MAX = 1000;

type RpcResponse<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

/**
 * Runs a `staff_list_*` call (`run(limit, offset)`): one UI page (a page past the end falls back
 * to page 1), or for exports the first `limit` rows in chunks of 1000. The total is the window
 * count every row carries.
 */
async function readRpc<T extends { total_count: number }>(
  name: string,
  paging: AdminPaging,
  run: (limit: number, offset: number) => RpcResponse<T>,
): Promise<PagedResult<T>> {
  if ('limit' in paging) {
    const rows: T[] = [];
    for (let offset = 0; offset < paging.limit; offset += RPC_MAX) {
      const size = Math.min(RPC_MAX, paging.limit - offset);
      const { data, error } = await run(size, offset);
      if (error) {
        console.error(`[admin] ${name} failed:`, error.message);
        break;
      }
      rows.push(...(data ?? []));
      if ((data ?? []).length < size) break;
    }
    return pagedResult(rows, Number(rows[0]?.total_count ?? 0), 1, paging.limit);
  }
  const { perPage } = paging;
  let page = paging.page;
  let { data, error } = await run(perPage, (page - 1) * perPage);
  if (!error && page > 1 && (data ?? []).length === 0) {
    page = 1;
    ({ data, error } = await run(perPage, 0));
  }
  if (error) {
    console.error(`[admin] ${name} failed:`, error.message);
    return pagedResult([], 0, page, perPage);
  }
  const rows = data ?? [];
  return pagedResult(rows, Number(rows[0]?.total_count ?? 0), page, perPage);
}

/** `YYYY-MM-DD` (a UTC day) -> ISO instant; `endOfDay` gives the start of the NEXT day. */
function dayBound(day: string | undefined, endOfDay: boolean): string | undefined {
  if (!day) return undefined;
  const date = new Date(`${day}T00:00:00Z`);
  if (endOfDay) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString();
}

export async function listAdminSessions(
  filter: AdminSessionsFilter,
  paging: AdminPaging,
): Promise<PagedResult<AdminSessionRow>> {
  await requireAdminPermission('sessions.view');
  const supabase = await createClient();
  return readRpc('staff_list_sessions', paging, (limit, offset) =>
    supabase.rpc('staff_list_sessions', {
      p_search: filter.q || undefined,
      p_status: filter.status,
      p_from: dayBound(filter.from, false),
      p_to: dayBound(filter.to, true),
      p_has_report: filter.report ? filter.report === 'yes' : undefined,
      p_sort: filter.sort,
      p_limit: limit,
      p_offset: offset,
    }),
  );
}

export async function listAdminReports(
  filter: AdminReportsFilter,
  paging: AdminPaging,
): Promise<PagedResult<AdminReportRow>> {
  await requireAdminPermission('sessions.view');
  const supabase = await createClient();
  return readRpc('staff_list_session_reports', paging, (limit, offset) =>
    supabase.rpc('staff_list_session_reports', {
      p_search: filter.q || undefined,
      p_status: filter.status,
      p_reason: filter.reason,
      p_limit: limit,
      p_offset: offset,
    }),
  );
}

export async function listAdminReviews(
  filter: AdminReviewsFilter,
  paging: AdminPaging,
): Promise<PagedResult<AdminReviewRow>> {
  await requireAdminPermission('sessions.view');
  const supabase = await createClient();
  return readRpc('staff_list_session_reviews', paging, (limit, offset) =>
    supabase.rpc('staff_list_session_reviews', {
      p_search: filter.q || undefined,
      p_hidden: filter.visibility ? filter.visibility === 'hidden' : undefined,
      p_rating: filter.rating ? Number(filter.rating) : undefined,
      p_limit: limit,
      p_offset: offset,
    }),
  );
}

/** Open reports waiting for a decision (admin menu badge). */
export async function countOpenSessionReports(): Promise<number> {
  const supabase = await createClient();
  const { count } = await supabase
    .from('session_reports')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'open');
  return count ?? 0;
}

// -----------------------------------------------------------------------------
// Detail
// -----------------------------------------------------------------------------

type Tables = Database['public']['Tables'];
export type AdminSessionRecord = Tables['sessions']['Row'];
export type AdminSessionProposal = Tables['session_time_proposals']['Row'];
export type AdminSessionReport = Tables['session_reports']['Row'];
export type AdminSessionReview = Tables['session_reviews']['Row'];

export type AdminSessionParticipant = {
  id: string;
  name: string;
  username: string;
  email: string | null;
  timeZone: string;
};

export type AdminSessionDetail = {
  session: AdminSessionRecord;
  mindsetter: AdminSessionParticipant;
  booker: AdminSessionParticipant;
  proposals: AdminSessionProposal[];
  reports: AdminSessionReport[];
  review: AdminSessionReview | null;
  /** id -> display name, for whoever cancelled / proposed / reported / resolved. */
  names: Record<string, string>;
};

function displayName(p: {
  full_name: string | null;
  last_name: string | null;
  username: string;
}): string {
  return [p.full_name, p.last_name].filter(Boolean).join(' ').trim() || `@${p.username}`;
}

function validZone(zone: string | null | undefined): string | null {
  if (!zone) return null;
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return canonicalTimeZone(zone);
  } catch {
    return null;
  }
}

export async function getAdminSessionDetail(id: string): Promise<AdminSessionDetail | null> {
  await requireAdminPermission('sessions.view');
  const supabase = await createClient();
  const { data: session, error } = await supabase
    .from('sessions')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) console.error('[admin] session read failed:', error.message);
  if (!session) return null;

  const [proposals, reports, review] = await Promise.all([
    supabase
      .from('session_time_proposals')
      .select('*')
      .eq('session_id', id)
      .order('created_at', { ascending: true }),
    supabase
      .from('session_reports')
      .select('*')
      .eq('session_id', id)
      .order('created_at', { ascending: true }),
    supabase.from('session_reviews').select('*').eq('session_id', id).maybeSingle(),
  ]);

  const ids = [
    ...new Set(
      [
        session.mindsetter_id,
        session.booker_id,
        session.cancelled_by,
        review.data?.author_id,
        review.data?.hidden_by,
        ...(proposals.data ?? []).map((p) => p.proposed_by),
        ...(reports.data ?? []).flatMap((r) => [r.reporter_id, r.resolved_by]),
      ].filter((value): value is string => Boolean(value)),
    ),
  ];
  const [profiles, settings, mindsetterUser, bookerUser] = await Promise.all([
    supabase.from('profiles').select('id, full_name, last_name, username, timezone').in('id', ids),
    session.mindsetter_id
      ? supabase
          .from('session_settings')
          .select('timezone')
          .eq('mindsetter_id', session.mindsetter_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    session.mindsetter_id
      ? supabase.rpc('staff_list_users', { p_user_id: session.mindsetter_id, p_limit: 1 })
      : Promise.resolve({ data: null }),
    session.booker_id
      ? supabase.rpc('staff_list_users', { p_user_id: session.booker_id, p_limit: 1 })
      : Promise.resolve({ data: null }),
  ]);

  const byId = new Map((profiles.data ?? []).map((p) => [p.id, p]));
  const names: Record<string, string> = {};
  for (const [pid, p] of byId) names[pid] = displayName(p);

  const participant = (
    pid: string | null,
    email: string | null | undefined,
    zone: string | null,
  ): AdminSessionParticipant => {
    const p = pid ? byId.get(pid) : undefined;
    return {
      id: pid ?? '',
      name: p ? displayName(p) : '—',
      username: p?.username ?? '',
      email: email ?? null,
      timeZone: validZone(zone) ?? validZone(p?.timezone) ?? 'UTC',
    };
  };

  return {
    session,
    mindsetter: participant(
      session.mindsetter_id,
      mindsetterUser.data?.[0]?.email,
      settings.data?.timezone ?? null,
    ),
    booker: participant(session.booker_id, bookerUser.data?.[0]?.email, session.booker_timezone),
    proposals: proposals.data ?? [],
    reports: reports.data ?? [],
    review: review.data ?? null,
    names,
  };
}

// -----------------------------------------------------------------------------
// Export
// -----------------------------------------------------------------------------

/** Rows of the Sessions / Reviews export (first 5000 matches of the list's own filters). */
export async function listSessionExportRows(
  list: 'sessions' | 'reviews',
  params: Record<string, string | undefined>,
): Promise<{ columns: string[]; rows: Record<string, string>[] }> {
  await requireAdminPermission('users.export');
  const paging = { limit: ADMIN_EXPORT_LIMIT };
  if (list === 'sessions') {
    const { rows } = await listAdminSessions(adminSessionsFilterSchema.parse(params), paging);
    return {
      columns: [
        'starts_at',
        'status',
        'mindsetter',
        'mindsetter_email',
        'booker',
        'booker_email',
        'duration_min',
        'topic',
        'open_reports',
        'review_rating',
        'created_at',
      ],
      rows: rows.map((r) => ({
        starts_at: r.starts_at ?? '',
        status: r.status,
        mindsetter: r.mindsetter_name ?? '',
        mindsetter_email: r.mindsetter_email ?? '',
        booker: r.booker_name ?? '',
        booker_email: r.booker_email ?? '',
        duration_min: String(r.duration_min ?? ''),
        topic: r.topic ?? '',
        open_reports: String(r.open_reports ?? 0),
        review_rating: r.review_rating ? String(r.review_rating) : '',
        created_at: r.created_at ?? '',
      })),
    };
  }
  const { rows } = await listAdminReviews(adminReviewsFilterSchema.parse(params), paging);
  return {
    columns: [
      'created_at',
      'rating',
      'review',
      'visibility',
      'hidden_reason',
      'author',
      'author_email',
      'mindsetter',
      'mindsetter_email',
    ],
    rows: rows.map((r) => ({
      created_at: r.created_at ?? '',
      rating: String(r.rating),
      review: r.body ?? '',
      visibility: r.is_hidden ? 'Hidden' : 'Visible',
      hidden_reason: r.hidden_reason ?? '',
      author: r.author_name ?? '',
      author_email: r.author_email ?? '',
      mindsetter: r.mindsetter_name ?? '',
      mindsetter_email: r.mindsetter_email ?? '',
    })),
  };
}
