-- =============================================================================
-- Free 1:1 sessions, step 1 — booking by request (docs/sessions-step1.md)
-- =============================================================================
-- Extends `sessions` (20260701100200_sessions.sql) so a Member can REQUEST a free
-- 1:1 slot with a Mindsetter, the Mindsetter accepts / declines, and the row
-- later becomes completed automatically. The paid lifecycle (completed_pending /
-- held / paid_out / disputed) is kept untouched for the payments stage.
--
--   free:  requested -> scheduled -> completed
--                    -> declined | expired | cancelled
--   paid:  scheduled -> completed_pending -> held -> paid_out | disputed | cancelled
--
-- Pre-migration check (2026-12-01, hosted TEST project lslkbqoedrpnuwtqlvio, via
-- `supabase db query --linked`, read-only): `sessions` has 0 rows,
-- `availability_slots` 0 rows. The DDL is nevertheless written to be safe with
-- legacy rows: every new column is nullable, and the "requested/scheduled need
-- times" check is added NOT VALID (enforced for every new/updated row, legacy
-- rows are not re-checked).
--
-- RLS is unchanged: participants + staff can SELECT, there is NO client
-- INSERT/UPDATE/DELETE policy. All writes go through server code (service role).
--
-- Also here: session_meeting_links (private default meeting URL — kept out of the
-- publicly readable session_settings), session_busy_ranges() (anonymised busy
-- windows for the booking page) and a pg_cron lifecycle tick.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. sessions — new columns, checks, no-double-booking constraints, indexes
-- -----------------------------------------------------------------------------
create extension if not exists btree_gist with schema extensions;

alter table sessions
  add column if not exists starts_at       timestamptz,
  add column if not exists ends_at         timestamptz,
  add column if not exists duration_min    int,
  add column if not exists request_message text,
  add column if not exists booker_timezone text,
  add column if not exists responded_at    timestamptz,
  add column if not exists expires_at      timestamptz,
  add column if not exists cancelled_at    timestamptz,
  add column if not exists cancelled_by    uuid references profiles(id) on delete set null,
  add column if not exists cancel_reason   text;

-- Status: old paid values + the free-session ones; new rows start as 'requested'.
alter table sessions drop constraint if exists sessions_status_check;
alter table sessions
  add constraint sessions_status_check
  check (status in (
    'requested', 'scheduled', 'declined', 'expired', 'completed', 'cancelled',
    'completed_pending', 'held', 'paid_out', 'disputed'
  ));
alter table sessions alter column status set default 'requested';

alter table sessions drop constraint if exists sessions_duration_min_check;
alter table sessions
  add constraint sessions_duration_min_check
  check (duration_min is null or duration_min in (30, 45, 60, 90));

alter table sessions drop constraint if exists sessions_request_message_check;
alter table sessions
  add constraint sessions_request_message_check
  check (request_message is null or char_length(request_message) <= 1000);

alter table sessions drop constraint if exists sessions_booker_timezone_check;
alter table sessions
  add constraint sessions_booker_timezone_check
  check (booker_timezone is null or char_length(booker_timezone) <= 64);

alter table sessions drop constraint if exists sessions_cancel_reason_check;
alter table sessions
  add constraint sessions_cancel_reason_check
  check (cancel_reason is null or char_length(cancel_reason) <= 500);

alter table sessions drop constraint if exists sessions_meet_url_check;
alter table sessions
  add constraint sessions_meet_url_check
  check (meet_url is null or (meet_url like 'https://%' and char_length(meet_url) <= 500));

alter table sessions drop constraint if exists sessions_time_order_check;
alter table sessions
  add constraint sessions_time_order_check
  check (starts_at is null or ends_at is null or ends_at > starts_at);

alter table sessions drop constraint if exists sessions_not_self_check;
alter table sessions
  add constraint sessions_not_self_check
  check (booker_id <> mindsetter_id);

alter table sessions drop constraint if exists sessions_active_has_times_check;
alter table sessions
  add constraint sessions_active_has_times_check
  check (status not in ('requested', 'scheduled') or (starts_at is not null and ends_at is not null))
  not valid;

-- No double booking, enforced by the database: an active (requested/scheduled)
-- session occupies [starts_at, ends_at) for BOTH the Mindsetter and the booker.
alter table sessions drop constraint if exists sessions_no_overlap_mindsetter;
alter table sessions
  add constraint sessions_no_overlap_mindsetter
  exclude using gist (
    mindsetter_id with =,
    tstzrange(starts_at, ends_at, '[)') with &&
  )
  where (status in ('requested', 'scheduled') and starts_at is not null and ends_at is not null);

alter table sessions drop constraint if exists sessions_no_overlap_booker;
alter table sessions
  add constraint sessions_no_overlap_booker
  exclude using gist (
    booker_id with =,
    tstzrange(starts_at, ends_at, '[)') with &&
  )
  where (status in ('requested', 'scheduled') and starts_at is not null and ends_at is not null);

create index if not exists sessions_mindsetter_starts_idx on sessions (mindsetter_id, starts_at);
create index if not exists sessions_booker_starts_idx on sessions (booker_id, starts_at);
create index if not exists sessions_requested_expires_idx on sessions (expires_at) where status = 'requested';
create index if not exists sessions_scheduled_ends_idx on sessions (ends_at) where status = 'scheduled';

comment on table sessions is
  'Booked 1:1 sessions. FREE lifecycle (written only by server code / service role): requested -> scheduled (Mindsetter accepts) -> completed (pg_cron after ends_at); or declined / expired (no answer by expires_at) / cancelled (either side, before start). PAID lifecycle (payments stage): scheduled -> (mutual confirmation) completed_pending -> held (+48h) -> paid_out | disputed | cancelled. requested/scheduled rows occupy [starts_at, ends_at) — overlaps per mindsetter and per booker are rejected by EXCLUDE constraints. Participants and staff can SELECT; no client write policies.';

-- RLS policy "sessions_read_own" from 20260701100200_sessions.sql stays as is.

-- -----------------------------------------------------------------------------
-- 2. session_meeting_links — private default meeting URL (owner + staff only)
-- -----------------------------------------------------------------------------
create table if not exists session_meeting_links (
  mindsetter_id uuid primary key references profiles(id) on delete cascade,
  meeting_url   text not null
                check (meeting_url like 'https://%' and char_length(meeting_url) <= 500),
  created_at    timestamptz default now(),
  updated_at    timestamptz default now()
);

comment on table session_meeting_links is
  'Mindsetter''s private default meeting link (Google Meet / Zoom). Separate from session_settings because that table is publicly readable. The app copies it into sessions.meet_url when the Mindsetter accepts a request. Owner has full access to the own row; staff can read.';

alter table session_meeting_links enable row level security;

create policy "session_meeting_links_select_own_or_staff" on session_meeting_links
  for select
  using (auth.uid() = mindsetter_id or is_staff(auth.uid()));

create policy "session_meeting_links_insert_own" on session_meeting_links
  for insert
  with check (auth.uid() = mindsetter_id);

create policy "session_meeting_links_update_own" on session_meeting_links
  for update
  using (auth.uid() = mindsetter_id)
  with check (auth.uid() = mindsetter_id);

create policy "session_meeting_links_delete_own" on session_meeting_links
  for delete
  using (auth.uid() = mindsetter_id);

drop trigger if exists set_session_meeting_links_updated_at on session_meeting_links;
create trigger set_session_meeting_links_updated_at
  before update on session_meeting_links
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 3. session_busy_ranges — anonymised busy windows for the booking page
-- -----------------------------------------------------------------------------
-- Returns ONLY (starts_at, ends_at): no booker, topic, status or message.
create or replace function public.session_busy_ranges(
  p_mindsetter uuid,
  p_from       timestamptz,
  p_to         timestamptz
)
returns table (starts_at timestamptz, ends_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select s.starts_at, s.ends_at
  from public.sessions s
  where s.mindsetter_id = p_mindsetter
    and s.status in ('requested', 'scheduled')
    and s.starts_at is not null
    and s.ends_at is not null
    and s.starts_at < least(p_to, p_from + interval '62 days')
    and s.ends_at > p_from
  order by s.starts_at;
$$;

comment on function public.session_busy_ranges(uuid, timestamptz, timestamptz) is
  'Busy windows (starts_at, ends_at only) of a Mindsetter''s requested/scheduled sessions overlapping [p_from, p_to), window capped to 62 days. SECURITY DEFINER so the public booking page can compute free slots without seeing who booked or why.';

revoke execute on function public.session_busy_ranges(uuid, timestamptz, timestamptz) from public;
grant execute on function public.session_busy_ranges(uuid, timestamptz, timestamptz) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- 4. session_lifecycle_tick — pg_cron: expire stale requests, complete past sessions
-- -----------------------------------------------------------------------------
create or replace function public.session_lifecycle_tick()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.sessions
  set status = 'expired'
  where status = 'requested'
    and expires_at is not null
    and expires_at <= now();

  update public.sessions
  set status = 'completed'
  where status = 'scheduled'
    and ends_at is not null
    and ends_at <= now();
end;
$$;

comment on function public.session_lifecycle_tick() is
  'pg_cron target (job "session-lifecycle-tick", every 10 min): requested rows past expires_at -> expired; scheduled rows past ends_at -> completed. Cron-only, not client-callable.';

-- Named explicitly: Supabase default privileges grant EXECUTE to anon/authenticated.
revoke execute on function public.session_lifecycle_tick() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'session-lifecycle-tick';

select cron.schedule(
  'session-lifecycle-tick',
  '*/10 * * * *',
  $$ select public.session_lifecycle_tick(); $$
);
