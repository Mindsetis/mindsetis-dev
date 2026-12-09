-- =============================================================================
-- Free 1:1 sessions — hardening after the security review (01.12.2026)
-- =============================================================================
-- Follows 20261201100000_free_sessions_booking.sql (`docs/sessions-step1.md`):
--
--   1. session_lifecycle_tick() touches FREE sessions only. Paid ones will need the mutual
--      "did it happen" confirmation and the 48 h hold (spec §3.3) — the timer must never jump
--      them straight to `completed`.
--   2. session_busy_ranges() answers only for a Mindsetter who is actually bookable (published,
--      not blocked, taking free requests) and never for the past — before, any uuid's schedule
--      (also a hidden profile's) could be read, history included.
--   3. One open request per booker → Mindsetter is now a database rule (partial unique index),
--      so two parallel requests can't both get in.
--
-- Do not edit after it has been applied — add a new migration instead.
-- =============================================================================

-- 1 ---------------------------------------------------------------------------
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
    and session_type = 'free'
    and expires_at is not null
    and expires_at <= now();

  update public.sessions
  set status = 'completed'
  where status = 'scheduled'
    and session_type = 'free'
    and ends_at is not null
    and ends_at <= now();
end;
$$;

comment on function public.session_lifecycle_tick() is
  'pg_cron (every 10 min): FREE sessions only — unanswered requests past expires_at -> expired, scheduled sessions past ends_at -> completed. Paid sessions keep their own confirmation/hold cycle. Not callable by clients.';

revoke all on function public.session_lifecycle_tick() from public, anon, authenticated;

-- 2 ---------------------------------------------------------------------------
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
  with win as (
    select
      greatest(p_from, now() - interval '1 day') as from_at,
      least(p_to, greatest(p_from, now() - interval '1 day') + interval '62 days') as to_at
  )
  select s.starts_at, s.ends_at
  from public.sessions s
  cross join win
  where s.mindsetter_id = p_mindsetter
    and s.status in ('requested', 'scheduled')
    and s.starts_at is not null
    and s.ends_at is not null
    and s.starts_at < win.to_at
    and s.ends_at > win.from_at
    and public.is_public_mindsetter(p_mindsetter)
    and exists (
      select 1
      from public.session_settings ss
      where ss.mindsetter_id = p_mindsetter
        and ss.accepts_bookings = true
        and ss.session_type = 'free'
    )
  order by s.starts_at;
$$;

comment on function public.session_busy_ranges(uuid, timestamptz, timestamptz) is
  'Booking page: the times (only starts_at/ends_at — never who or why) a bookable Mindsetter already has requested or scheduled, from at most 1 day ago, window capped at 62 days. Empty for anyone not published, blocked or not taking free requests.';

revoke all on function public.session_busy_ranges(uuid, timestamptz, timestamptz) from public;
grant execute on function public.session_busy_ranges(uuid, timestamptz, timestamptz) to anon, authenticated;

-- 3 ---------------------------------------------------------------------------
create unique index if not exists sessions_one_open_request_per_pair
  on public.sessions (booker_id, mindsetter_id)
  where status = 'requested';

comment on index public.sessions_one_open_request_per_pair is
  'A booker may have at most one unanswered request to the same Mindsetter (SESSION_RULES.maxOpenRequestsPerMindsetter), enforced atomically.';
