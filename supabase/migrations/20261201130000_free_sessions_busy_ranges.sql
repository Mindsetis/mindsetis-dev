-- =============================================================================
-- Free 1:1 sessions — busy time also counts the Mindsetter's own bookings (01.12.2026)
-- =============================================================================
-- Code review of 20261201100000 / 20261201120000:
--   * A Mindsetter can also book other Mindsetters. Those sessions (where they are the BOOKER)
--     were not subtracted from their free slots, so a slot was offered and the accept then failed
--     with "you already have a session at this time". Now both roles count.
--   * A request past its answer deadline (`expires_at`) no longer holds the time, even in the
--     few minutes before the 10-minute timer flips it to `expired`.
-- Same signature, security definer, guards and grants as in 20261201120000.
--
-- Do not edit after it has been applied — add a new migration instead.
-- =============================================================================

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
  where (s.mindsetter_id = p_mindsetter or s.booker_id = p_mindsetter)
    and (
      s.status = 'scheduled'
      or (s.status = 'requested' and (s.expires_at is null or s.expires_at > now()))
    )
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
  'Booking page: the times (only starts_at/ends_at — never who or why) a bookable Mindsetter is busy — their requested/scheduled sessions as Mindsetter AND as booker, unexpired requests only — from at most 1 day ago, window capped at 62 days. Empty for anyone not published, blocked or not taking free requests.';

revoke all on function public.session_busy_ranges(uuid, timestamptz, timestamptz) from public;
grant execute on function public.session_busy_ranges(uuid, timestamptz, timestamptz) to anon, authenticated;
