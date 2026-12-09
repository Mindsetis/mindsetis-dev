-- =============================================================================
-- Free 1:1 sessions, step 2 — hardening after the security review (01.12.2026)
-- =============================================================================
-- Follows 20261201150000_free_sessions_step2.sql:
--   M1  public_mindsetter_reviews(): an author whose page is hidden (profiles.page_hidden) is not
--       exposed — the review stays, shown as "Mindsetis member" without username / avatar /
--       job title / company.
--   L2  session_reschedule_busy_ranges(): answers only while p_session is requested / scheduled.
--   L6  admin_cancel_session(): free sessions only until payments exist.
--   L10 sessions: old table grants tightened — clients keep SELECT (RLS sessions_read_own),
--       every write is service_role.
-- Do not edit after it has been applied — add a new migration instead.
-- =============================================================================

-- M1 ---------------------------------------------------------------------------
create or replace function public.public_mindsetter_reviews(p_mindsetter uuid, p_limit int default 24)
returns table (
  id                uuid,
  rating            int,
  body              text,
  created_at        timestamptz,
  author_name       text,
  author_username   text,
  author_avatar_url text,
  author_job_title  text,
  author_company    text,
  author_verified   boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select
    r.id,
    r.rating,
    r.body,
    r.created_at,
    case when a.page_hidden then 'Mindsetis member'
         else public.session_display_name(a.full_name, a.last_name, a.username) end,
    case when a.page_hidden then null else a.username::text end,
    case when a.page_hidden then null else a.avatar_url::text end,
    case when a.page_hidden then null else a.job_title::text end,
    case when a.page_hidden then null else a.company::text end,
    a.verification_status = 'verified'
  from public.session_reviews r
  join public.profiles a on a.id = r.author_id
  where r.mindsetter_id = p_mindsetter
    and not r.is_hidden
    and coalesce(a.is_blocked, false) = false
    and public.is_public_mindsetter(p_mindsetter)
  order by r.created_at desc
  limit greatest(1, least(coalesce(p_limit, 24), 50));
$$;

comment on function public.public_mindsetter_reviews(uuid, int) is
  'Public reviews of a published Mindsetter: not hidden, author not blocked, newest first, limit capped at 50. An author with a hidden page (profiles.page_hidden) is shown as "Mindsetis member" with no username/avatar/job title/company. Empty for a Mindsetter who is not public. Callable by anon and authenticated.';

revoke all on function public.public_mindsetter_reviews(uuid, int) from public;
grant execute on function public.public_mindsetter_reviews(uuid, int) to anon, authenticated;

-- L2 ---------------------------------------------------------------------------
create or replace function public.session_reschedule_busy_ranges(
  p_session uuid,
  p_from    timestamptz,
  p_to      timestamptz
)
returns table (starts_at timestamptz, ends_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  with me as (
    select s.mindsetter_id, s.booker_id
    from public.sessions s
    where s.id = p_session
      and s.status in ('requested', 'scheduled')
      and auth.uid() is not null
      and auth.uid() in (s.mindsetter_id, s.booker_id)
  ),
  win as (
    select
      greatest(p_from, now() - interval '1 day') as from_at,
      least(p_to, greatest(p_from, now() - interval '1 day') + interval '62 days') as to_at
  )
  select s.starts_at, s.ends_at
  from public.sessions s
  cross join me
  cross join win
  where s.id <> p_session
    and (
      s.mindsetter_id in (me.mindsetter_id, me.booker_id)
      or s.booker_id in (me.mindsetter_id, me.booker_id)
    )
    and (
      s.status = 'scheduled'
      or (s.status = 'requested' and (s.expires_at is null or s.expires_at > now()))
    )
    and s.starts_at is not null
    and s.ends_at is not null
    and s.starts_at < win.to_at
    and s.ends_at > win.from_at
  order by s.starts_at;
$$;

comment on function public.session_reschedule_busy_ranges(uuid, timestamptz, timestamptz) is
  'Reschedule screen: times only (starts_at, ends_at) of the requested (unexpired) / scheduled sessions of BOTH participants (either role), excluding p_session itself, window clamped to [now - 1 day, +62 days]. Empty unless the caller is a participant of p_session AND p_session is still requested/scheduled. authenticated only.';

revoke all on function public.session_reschedule_busy_ranges(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.session_reschedule_busy_ranges(uuid, timestamptz, timestamptz) to authenticated;

-- L6 ---------------------------------------------------------------------------
create or replace function public.admin_cancel_session(p_session uuid, p_reason text)
returns table (
  id              uuid,
  mindsetter_id   uuid,
  booker_id       uuid,
  starts_at       timestamptz,
  ends_at         timestamptz,
  duration_min    int,
  topic           text,
  booker_timezone text
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor  uuid := auth.uid();
  v_reason text := btrim(coalesce(p_reason, ''));
  s        public.sessions%rowtype;
  v_uid    uuid;
begin
  if v_actor is null or not public.is_admin(v_actor) then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if v_reason = '' or char_length(v_reason) > 500 then
    raise exception 'reason is required (max 500 characters)' using errcode = '22023';
  end if;

  select * into s from public.sessions where public.sessions.id = p_session for update;
  if not found then
    raise exception 'session not found' using errcode = 'P0002';
  end if;
  if s.session_type <> 'free' then
    raise exception 'only free sessions can be cancelled here (paid sessions need the payments flow)'
      using errcode = '23514';
  end if;
  if s.status not in ('requested', 'scheduled') then
    raise exception 'session cannot be cancelled in status %', s.status using errcode = '23514';
  end if;

  update public.sessions
  set status = 'cancelled',
      cancelled_at = now(),
      cancelled_by = v_actor,
      cancel_reason = v_reason,
      meet_url = null
  where public.sessions.id = p_session;

  update public.session_time_proposals
  set status = 'withdrawn', responded_at = now()
  where session_id = p_session and status = 'pending';

  foreach v_uid in array array[s.mindsetter_id, s.booker_id] loop
    if v_uid is not null then
      perform public.notify_user(
        v_uid, 'session_cancelled',
        coalesce(public.session_notification_payload(p_session, v_uid), '{}'::jsonb)
          || jsonb_build_object('byMindsetis', true),
        'session_cancelled:' || p_session::text || ':' || v_uid::text
      );
    end if;
  end loop;

  insert into public.staff_audit_log (actor_id, target_user_id, target_ref, action, details)
  values (
    v_actor, s.booker_id, p_session::text, 'session.cancel',
    jsonb_build_object(
      'reason', v_reason, 'from', s.status,
      'mindsetterId', s.mindsetter_id, 'bookerId', s.booker_id
    )
  );

  return query
  select s.id, s.mindsetter_id, s.booker_id, s.starts_at, s.ends_at, s.duration_min,
         s.topic::text, s.booker_timezone::text;
end;
$$;

comment on function public.admin_cancel_session(uuid, text) is
  'Admin: cancel a FREE requested/scheduled session with a required reason (<=500): sets cancelled/cancelled_at/cancelled_by/cancel_reason, clears meet_url, withdraws pending time proposals, notifies both participants (session_cancelled, byMindsetis = true) and logs session.cancel. Paid sessions are refused until the payments flow exists. Returns the data the server needs to send the e-mails. Admin only, authenticated only.';

revoke all on function public.admin_cancel_session(uuid, text) from public, anon;
grant execute on function public.admin_cancel_session(uuid, text) to authenticated;

-- L10 --------------------------------------------------------------------------
revoke insert, update, delete, truncate, references, trigger on public.sessions from anon, authenticated;
