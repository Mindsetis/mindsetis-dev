-- =============================================================================
-- Free 1:1 sessions, step 2 — notifications, reschedule proposals, "did it happen"
-- confirmation, reports, reviews, admin back office (docs/sessions-step2.md)
-- =============================================================================
-- Follows 20261201100000 / 20261201120000 / 20261201130000. Adds:
--   1. sessions: confirmation timestamps + reschedule counter.
--   2. session_time_proposals   - "Change the time" proposals (one pending per session).
--   3. session_reports          - "Report a problem" (only the reporter and staff can read).
--   4. session_reviews          - one review per session; public read only through
--                                 public_mindsetter_reviews().
--   5. notifications            - bell; notify_user() / mark_notifications_read() /
--                                 session_notification_payload().
--   6. session_lifecycle_tick() - extended (still FREE sessions only; all inserts idempotent).
--   7. session_reschedule_busy_ranges().
--   8. profiles trigger         - 'profile_verified' notification.
--   9. Admin RPCs               - staff_list_sessions / staff_list_session_reports /
--                                 staff_list_session_reviews / admin_cancel_session /
--                                 admin_resolve_session_reports / admin_set_review_hidden.
-- Every new table: RLS on, SELECT policies only (no client INSERT/UPDATE/DELETE); all writes go
-- through server code (service role) or the security-definer functions below.
-- Do not edit after it has been applied — add a new migration instead.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Internal helper: display name
-- -----------------------------------------------------------------------------
create or replace function public.session_display_name(p_full text, p_last text, p_username text)
returns text
language sql
immutable
set search_path = public
as $$
  select coalesce(nullif(btrim(coalesce(p_full, '') || ' ' || coalesce(p_last, '')), ''), p_username);
$$;

revoke all on function public.session_display_name(text, text, text) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 1. sessions — confirmation timestamps, reschedule counter
-- -----------------------------------------------------------------------------
alter table public.sessions
  add column if not exists booker_confirmed_at     timestamptz,
  add column if not exists mindsetter_confirmed_at timestamptz,
  add column if not exists reschedule_count        int not null default 0;

alter table public.sessions drop constraint if exists sessions_reschedule_count_check;
alter table public.sessions
  add constraint sessions_reschedule_count_check check (reschedule_count >= 0);

comment on table public.sessions is
  'Booked 1:1 sessions. FREE lifecycle (written only by server code / service role): requested -> scheduled (Mindsetter accepts; time may be rescheduled via session_time_proposals) -> completed (pg_cron after ends_at; both sides may confirm "it happened": booker_confirmed_at / mindsetter_confirmed_at) -> disputed (a session_reports row) -> completed | cancelled (admin resolution); or declined / expired (no answer by expires_at) / cancelled (either side before start, or admin). PAID lifecycle (payments stage): scheduled -> (mutual confirmation) completed_pending -> held (+48h) -> paid_out | disputed | cancelled. requested/scheduled rows occupy [starts_at, ends_at) — overlaps per mindsetter and per booker are rejected by EXCLUDE constraints. Participants and staff can SELECT; no client write policies.';

-- -----------------------------------------------------------------------------
-- 2. session_time_proposals
-- -----------------------------------------------------------------------------
create table if not exists public.session_time_proposals (
  id           uuid primary key default gen_random_uuid(),
  session_id   uuid not null references public.sessions(id) on delete cascade,
  proposed_by  uuid not null references public.profiles(id) on delete cascade,
  starts_at    timestamptz not null,
  ends_at      timestamptz not null,
  meet_url     text check (meet_url is null or (meet_url like 'https://%' and char_length(meet_url) <= 500)),
  status       text not null default 'pending'
               check (status in ('pending', 'accepted', 'declined', 'withdrawn', 'expired')),
  expires_at   timestamptz not null,
  responded_at timestamptz,
  created_at   timestamptz default now(),
  updated_at   timestamptz default now(),
  constraint session_time_proposals_time_order check (ends_at > starts_at)
);

comment on table public.session_time_proposals is
  'Reschedule proposals ("Change the time" / Mindsetter''s "Suggest another time" on a request). One pending proposal per session at a time. meet_url = the Mindsetter''s link when suggesting a time on a still-unanswered request. Participants and staff can SELECT; written only by server code (service role) and session_lifecycle_tick().';

create unique index if not exists session_time_proposals_one_pending
  on public.session_time_proposals (session_id) where status = 'pending';
create index if not exists session_time_proposals_session_idx
  on public.session_time_proposals (session_id, created_at);
create index if not exists session_time_proposals_pending_expires_idx
  on public.session_time_proposals (expires_at) where status = 'pending';

drop trigger if exists set_session_time_proposals_updated_at on public.session_time_proposals;
create trigger set_session_time_proposals_updated_at
  before update on public.session_time_proposals
  for each row execute function public.set_updated_at();

alter table public.session_time_proposals enable row level security;

create policy "session_time_proposals_select_participant_or_staff" on public.session_time_proposals
  for select
  using (
    exists (
      select 1 from public.sessions s
      where s.id = session_time_proposals.session_id
        and auth.uid() in (s.mindsetter_id, s.booker_id)
    )
    or public.is_staff(auth.uid())
  );

revoke all on public.session_time_proposals from anon;
revoke insert, update, delete, truncate on public.session_time_proposals from authenticated;

-- -----------------------------------------------------------------------------
-- 3. session_reports
-- -----------------------------------------------------------------------------
create table if not exists public.session_reports (
  id              uuid primary key default gen_random_uuid(),
  session_id      uuid not null references public.sessions(id) on delete cascade,
  reporter_id     uuid not null references public.profiles(id) on delete cascade,
  reason          text not null
                  check (reason in ('did_not_take_place', 'no_show', 'technical', 'other')),
  details         text check (details is null or char_length(details) <= 2000),
  status          text not null default 'open' check (status in ('open', 'resolved')),
  outcome         text check (outcome is null or outcome in ('took_place', 'did_not_take_place')),
  resolution_note text check (resolution_note is null or char_length(resolution_note) <= 1000),
  resolved_by     uuid references public.profiles(id) on delete set null,
  resolved_at     timestamptz,
  created_at      timestamptz default now(),
  updated_at      timestamptz default now(),
  constraint session_reports_one_per_reporter unique (session_id, reporter_id)
);

comment on table public.session_reports is
  '"Report a problem" on a finished free session. One per (session, reporter). Only the reporter and staff can read it — the other participant must not. Written by server code (service role) and the admin_resolve_session_reports() function.';

create index if not exists session_reports_status_created_idx
  on public.session_reports (status, created_at desc);

drop trigger if exists set_session_reports_updated_at on public.session_reports;
create trigger set_session_reports_updated_at
  before update on public.session_reports
  for each row execute function public.set_updated_at();

alter table public.session_reports enable row level security;

create policy "session_reports_select_reporter_or_staff" on public.session_reports
  for select
  using (auth.uid() = reporter_id or public.is_staff(auth.uid()));

revoke all on public.session_reports from anon;
revoke insert, update, delete, truncate on public.session_reports from authenticated;

-- -----------------------------------------------------------------------------
-- 4. session_reviews
-- -----------------------------------------------------------------------------
create table if not exists public.session_reviews (
  id            uuid primary key default gen_random_uuid(),
  session_id    uuid not null unique references public.sessions(id) on delete cascade,
  mindsetter_id uuid not null references public.profiles(id) on delete cascade,
  author_id     uuid not null references public.profiles(id) on delete cascade,
  rating        int not null check (rating between 1 and 5),
  body          text check (body is null or char_length(body) <= 1000),
  is_hidden     boolean not null default false,
  hidden_reason text check (hidden_reason is null or char_length(hidden_reason) <= 500),
  hidden_by     uuid references public.profiles(id) on delete set null,
  hidden_at     timestamptz,
  created_at    timestamptz default now(),
  updated_at    timestamptz default now()
);

comment on table public.session_reviews is
  'Review of a finished free session by the booker (one per session). Public display only through public_mindsetter_reviews(). Author reads own; the Mindsetter reads own non-hidden ones; staff read all. Hide/unhide only via admin_set_review_hidden(); inserts by server code (service role).';

create index if not exists session_reviews_mindsetter_visible_idx
  on public.session_reviews (mindsetter_id, created_at desc) where not is_hidden;
create index if not exists session_reviews_author_idx
  on public.session_reviews (author_id);

drop trigger if exists set_session_reviews_updated_at on public.session_reviews;
create trigger set_session_reviews_updated_at
  before update on public.session_reviews
  for each row execute function public.set_updated_at();

alter table public.session_reviews enable row level security;

create policy "session_reviews_select_author_mindsetter_staff" on public.session_reviews
  for select
  using (
    auth.uid() = author_id
    or (auth.uid() = mindsetter_id and not is_hidden)
    or public.is_staff(auth.uid())
  );

revoke all on public.session_reviews from anon;
revoke insert, update, delete, truncate on public.session_reviews from authenticated;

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
    public.session_display_name(a.full_name, a.last_name, a.username),
    a.username::text,
    a.avatar_url::text,
    a.job_title::text,
    a.company::text,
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
  'Public reviews of a published Mindsetter: not hidden, author not blocked, newest first, limit capped at 50. Empty for a Mindsetter who is not public. Callable by anon and authenticated.';

revoke all on function public.public_mindsetter_reviews(uuid, int) from public;
grant execute on function public.public_mindsetter_reviews(uuid, int) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- 5. notifications
-- -----------------------------------------------------------------------------
create table if not exists public.notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  type       text not null check (type in (
               'session_request', 'session_accepted', 'session_declined', 'session_cancelled',
               'session_expired', 'session_starts_soon', 'time_proposed', 'time_accepted',
               'time_declined', 'time_expired', 'session_follow_up', 'review_received',
               'report_received', 'report_resolved', 'profile_verified'
             )),
  payload    jsonb not null default '{}'::jsonb
             check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 8192),
  read_at    timestamptz,
  dedup_key  text check (dedup_key is null or char_length(dedup_key) <= 200),
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

comment on table public.notifications is
  'In-app bell notifications. Text is rendered by the app from type + payload (camelCase: sessionId, startsAt, endsAt, durationMin, topic, asMindsetter, other{id,name,username,avatarUrl} + per-type extras) in the viewer''s language/time zone. Owner reads own; no client writes — created by notify_user() (service role / security-definer code), marked read via mark_notifications_read(). Rows older than 120 days are deleted by session_lifecycle_tick().';

create unique index if not exists notifications_dedup_key_uidx
  on public.notifications (dedup_key) where dedup_key is not null;
create index if not exists notifications_user_created_idx
  on public.notifications (user_id, created_at desc);
create index if not exists notifications_user_unread_idx
  on public.notifications (user_id) where read_at is null;
create index if not exists notifications_created_idx
  on public.notifications (created_at);

drop trigger if exists set_notifications_updated_at on public.notifications;
create trigger set_notifications_updated_at
  before update on public.notifications
  for each row execute function public.set_updated_at();

alter table public.notifications enable row level security;

create policy "notifications_select_own" on public.notifications
  for select
  using (auth.uid() = user_id);

revoke all on public.notifications from anon;
revoke insert, update, delete, truncate on public.notifications from authenticated;

create or replace function public.notify_user(
  p_user    uuid,
  p_type    text,
  p_payload jsonb,
  p_dedup   text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.notifications (user_id, type, payload, dedup_key)
  values (p_user, p_type, coalesce(p_payload, '{}'::jsonb), p_dedup)
  on conflict (dedup_key) where dedup_key is not null do nothing;
end;
$$;

comment on function public.notify_user(uuid, text, jsonb, text) is
  'Internal: insert a notification; a repeated dedup_key is silently ignored (idempotent). Service role / other security-definer functions only.';

revoke all on function public.notify_user(uuid, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.notify_user(uuid, text, jsonb, text) to service_role;

create or replace function public.mark_notifications_read(p_ids uuid[] default null)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
begin
  if auth.uid() is null then
    return 0;
  end if;
  update public.notifications n
  set read_at = now()
  where n.user_id = auth.uid()
    and n.read_at is null
    and (p_ids is null or n.id = any (p_ids));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

comment on function public.mark_notifications_read(uuid[]) is
  'Marks the CALLER''s unread notifications as read: all when p_ids is null, otherwise only the listed ids. Returns the number of rows changed. authenticated only.';

revoke all on function public.mark_notifications_read(uuid[]) from public, anon;
grant execute on function public.mark_notifications_read(uuid[]) to authenticated;

create or replace function public.session_notification_payload(p_session uuid, p_recipient uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'sessionId', s.id,
    'startsAt', s.starts_at,
    'endsAt', s.ends_at,
    'durationMin', s.duration_min,
    'topic', s.topic,
    'asMindsetter', (p_recipient = s.mindsetter_id),
    'other', jsonb_build_object(
      'id', o.id,
      'name', public.session_display_name(o.full_name, o.last_name, o.username),
      'username', o.username,
      'avatarUrl', o.avatar_url
    )
  )
  from public.sessions s
  join public.profiles o
    on o.id = case when p_recipient = s.mindsetter_id then s.booker_id else s.mindsetter_id end
  where s.id = p_session;
$$;

comment on function public.session_notification_payload(uuid, uuid) is
  'Internal: common notification payload for a session as seen by p_recipient ("other" = the participant who is not the recipient; for a non-participant recipient, the Mindsetter). Returns NULL when the session does not exist.';

revoke all on function public.session_notification_payload(uuid, uuid) from public, anon, authenticated;
grant execute on function public.session_notification_payload(uuid, uuid) to service_role;

-- -----------------------------------------------------------------------------
-- 6. session_lifecycle_tick — extended (FREE sessions only, idempotent notifications)
-- -----------------------------------------------------------------------------
create or replace function public.session_lifecycle_tick()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
begin
  -- 1. Unanswered requests expire; tell the booker.
  for r in
    with e as (
      update public.sessions
      set status = 'expired'
      where status = 'requested'
        and session_type = 'free'
        and expires_at is not null
        and expires_at <= now()
      returning id, booker_id
    )
    select id, booker_id from e
  loop
    perform public.notify_user(
      r.booker_id, 'session_expired',
      coalesce(public.session_notification_payload(r.id, r.booker_id), '{}'::jsonb),
      'session_expired:' || r.id
    );
  end loop;

  -- 2. Scheduled sessions past their end are completed.
  update public.sessions
  set status = 'completed'
  where status = 'scheduled'
    and session_type = 'free'
    and ends_at is not null
    and ends_at <= now();

  -- 3. Pending proposals of sessions that are no longer open are withdrawn (no notification).
  update public.session_time_proposals p
  set status = 'withdrawn', responded_at = now()
  where p.status = 'pending'
    and not exists (
      select 1 from public.sessions s
      where s.id = p.session_id and s.status in ('requested', 'scheduled')
    );

  -- 4. Pending proposals past their deadline expire; tell the proposer.
  for r in
    with e as (
      update public.session_time_proposals
      set status = 'expired', responded_at = now()
      where status = 'pending' and expires_at <= now()
      returning id, session_id, proposed_by, starts_at, ends_at
    )
    select id, session_id, proposed_by, starts_at, ends_at from e
  loop
    perform public.notify_user(
      r.proposed_by, 'time_expired',
      coalesce(public.session_notification_payload(r.session_id, r.proposed_by), '{}'::jsonb)
        || jsonb_build_object('proposedStartsAt', r.starts_at, 'proposedEndsAt', r.ends_at),
      'time_expired:' || r.id
    );
  end loop;

  -- 5. "Starts soon" (within the next 60 minutes) to both participants.
  for r in
    select s.id, s.starts_at, u.uid
    from public.sessions s
    cross join lateral (values (s.mindsetter_id), (s.booker_id)) as u(uid)
    where s.status = 'scheduled'
      and s.session_type = 'free'
      and s.starts_at > now()
      and s.starts_at <= now() + interval '60 minutes'
      and u.uid is not null
  loop
    perform public.notify_user(
      r.uid, 'session_starts_soon',
      coalesce(public.session_notification_payload(r.id, r.uid), '{}'::jsonb),
      'starts_soon:' || r.id || ':' || r.uid || ':' || (extract(epoch from r.starts_at))::bigint
    );
  end loop;

  -- 6. "How did it go?" one hour after the end, for two days.
  for r in
    select s.id, u.uid
    from public.sessions s
    cross join lateral (values (s.mindsetter_id), (s.booker_id)) as u(uid)
    where s.status = 'completed'
      and s.session_type = 'free'
      and s.ends_at is not null
      and s.ends_at <= now() - interval '1 hour'
      and s.ends_at > now() - interval '2 days'
      and u.uid is not null
  loop
    perform public.notify_user(
      r.uid, 'session_follow_up',
      coalesce(public.session_notification_payload(r.id, r.uid), '{}'::jsonb),
      'follow_up:' || r.id || ':' || r.uid
    );
  end loop;

  -- 7. Retention.
  delete from public.notifications where created_at < now() - interval '120 days';
end;
$$;

comment on function public.session_lifecycle_tick() is
  'pg_cron (every 10 min): FREE sessions only — unanswered requests -> expired (+notify booker); scheduled past ends_at -> completed; stale pending time proposals withdrawn / expired (+notify proposer); "starts soon" (<=60 min) and "follow up" (1 h..2 days after end) notifications; deletes notifications older than 120 days. All notification inserts are idempotent via dedup keys. Not callable by clients.';

revoke all on function public.session_lifecycle_tick() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 7. session_reschedule_busy_ranges
-- -----------------------------------------------------------------------------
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
  'Reschedule screen: times only (starts_at, ends_at) of the requested (unexpired) / scheduled sessions of BOTH participants (either role), excluding p_session itself, window clamped to [now - 1 day, +62 days]. Empty unless the caller is a participant of p_session. authenticated only.';

revoke all on function public.session_reschedule_busy_ranges(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.session_reschedule_busy_ranges(uuid, timestamptz, timestamptz) to authenticated;

-- -----------------------------------------------------------------------------
-- 8. profiles trigger — 'profile_verified'
-- -----------------------------------------------------------------------------
create or replace function public.notify_profile_verified()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.verification_status = 'verified' and old.verification_status is distinct from 'verified' then
    perform public.notify_user(
      new.id, 'profile_verified', '{}'::jsonb,
      'profile_verified:' || new.id::text || ':' || (extract(epoch from now()))::bigint::text
    );
  end if;
  return new;
end;
$$;

comment on function public.notify_profile_verified() is
  'AFTER UPDATE OF verification_status on profiles: when it becomes verified, creates a profile_verified notification.';

revoke all on function public.notify_profile_verified() from public, anon, authenticated;

drop trigger if exists notify_profile_verified on public.profiles;
create trigger notify_profile_verified
  after update of verification_status on public.profiles
  for each row execute function public.notify_profile_verified();

-- -----------------------------------------------------------------------------
-- 9. Admin RPCs
-- -----------------------------------------------------------------------------
create or replace function public.staff_list_sessions(
  p_search     text        default null,
  p_status     text        default null,
  p_from       timestamptz default null,
  p_to         timestamptz default null,
  p_has_report boolean     default null,
  p_sort       text        default null,
  p_limit      int         default 50,
  p_offset     int         default 0,
  p_type       text        default null
)
returns table (
  id                      uuid,
  session_type            text,
  status                  text,
  starts_at               timestamptz,
  ends_at                 timestamptz,
  duration_min            int,
  topic                   text,
  created_at              timestamptz,
  responded_at            timestamptz,
  cancelled_at            timestamptz,
  cancel_reason           text,
  reschedule_count        int,
  booker_confirmed_at     timestamptz,
  mindsetter_confirmed_at timestamptz,
  meet_url                text,
  mindsetter_id           uuid,
  mindsetter_name         text,
  mindsetter_username     text,
  mindsetter_email        text,
  mindsetter_timezone     text,
  booker_id               uuid,
  booker_name             text,
  booker_username         text,
  booker_email            text,
  booker_timezone         text,
  open_reports            bigint,
  has_review              boolean,
  review_rating           int,
  total_count             bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_pattern text;
begin
  if auth.uid() is null or not public.is_admin(auth.uid()) then
    raise exception 'admin only' using errcode = '42501';
  end if;

  v_pattern := case
    when p_search is null or btrim(p_search) = '' then null
    else '%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%'
  end;

  return query
  select
    s.id,
    s.session_type::text,
    s.status::text,
    s.starts_at,
    s.ends_at,
    s.duration_min,
    s.topic::text,
    s.created_at,
    s.responded_at,
    s.cancelled_at,
    s.cancel_reason::text,
    s.reschedule_count,
    s.booker_confirmed_at,
    s.mindsetter_confirmed_at,
    s.meet_url::text,
    m.id,
    public.session_display_name(m.full_name, m.last_name, m.username),
    m.username::text,
    mu.email::text,
    m.timezone::text,
    b.id,
    public.session_display_name(b.full_name, b.last_name, b.username),
    b.username::text,
    bu.email::text,
    coalesce(s.booker_timezone, b.timezone)::text,
    (select count(*) from public.session_reports r where r.session_id = s.id and r.status = 'open'),
    (rv.id is not null),
    rv.rating,
    count(*) over ()
  from public.sessions s
  left join public.profiles m on m.id = s.mindsetter_id
  left join auth.users mu on mu.id = s.mindsetter_id
  left join public.profiles b on b.id = s.booker_id
  left join auth.users bu on bu.id = s.booker_id
  left join public.session_reviews rv on rv.session_id = s.id
  where (p_status is null or s.status = p_status)
    and (p_type is null or s.session_type = p_type)
    and (p_from is null or s.starts_at >= p_from)
    and (p_to is null or s.starts_at < p_to)
    and (
      p_has_report is null
      or p_has_report = exists (select 1 from public.session_reports r2 where r2.session_id = s.id)
    )
    and (
      v_pattern is null
      or mu.email ilike v_pattern
      or bu.email ilike v_pattern
      or m.username ilike v_pattern
      or b.username ilike v_pattern
      or (coalesce(m.full_name, '') || ' ' || coalesce(m.last_name, '')) ilike v_pattern
      or (coalesce(b.full_name, '') || ' ' || coalesce(b.last_name, '')) ilike v_pattern
      or coalesce(s.topic, '') ilike v_pattern
    )
  order by
    case when p_sort = 'starts_asc' then s.starts_at end asc nulls last,
    case when p_sort = 'starts_desc' then s.starts_at end desc nulls last,
    s.created_at desc
  limit greatest(1, least(coalesce(p_limit, 50), 1000))
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

comment on function public.staff_list_sessions(text, text, timestamptz, timestamptz, boolean, text, int, int, text) is
  'Admin -> Sessions: free and paid sessions with both participants (name, username, email from auth.users, timezone), open report count, review flag/rating, search (names, usernames, emails, topic) / status / type / starts_at range / has-any-report filters, sort (starts_asc | starts_desc | default created desc), paging and a window total. Admin only (42501), authenticated only.';

revoke all on function public.staff_list_sessions(text, text, timestamptz, timestamptz, boolean, text, int, int, text) from public, anon;
grant execute on function public.staff_list_sessions(text, text, timestamptz, timestamptz, boolean, text, int, int, text) to authenticated;

create or replace function public.staff_list_session_reports(
  p_search text default null,
  p_status text default null,
  p_reason text default null,
  p_limit  int  default 50,
  p_offset int  default 0
)
returns table (
  id                uuid,
  session_id        uuid,
  reason            text,
  details           text,
  status            text,
  outcome           text,
  resolution_note   text,
  resolved_by       uuid,
  resolved_at       timestamptz,
  created_at        timestamptz,
  session_status    text,
  session_starts_at timestamptz,
  session_ends_at   timestamptz,
  session_topic     text,
  reporter_id       uuid,
  reporter_name     text,
  reporter_username text,
  reporter_email    text,
  other_id          uuid,
  other_name        text,
  other_username    text,
  other_email       text,
  total_count       bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_pattern text;
begin
  if auth.uid() is null or not public.is_admin(auth.uid()) then
    raise exception 'admin only' using errcode = '42501';
  end if;

  v_pattern := case
    when p_search is null or btrim(p_search) = '' then null
    else '%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%'
  end;

  return query
  select
    r.id,
    r.session_id,
    r.reason::text,
    r.details::text,
    r.status::text,
    r.outcome::text,
    r.resolution_note::text,
    r.resolved_by,
    r.resolved_at,
    r.created_at,
    s.status::text,
    s.starts_at,
    s.ends_at,
    s.topic::text,
    rp.id,
    public.session_display_name(rp.full_name, rp.last_name, rp.username),
    rp.username::text,
    ru.email::text,
    op.id,
    public.session_display_name(op.full_name, op.last_name, op.username),
    op.username::text,
    ou.email::text,
    count(*) over ()
  from public.session_reports r
  join public.sessions s on s.id = r.session_id
  left join public.profiles rp on rp.id = r.reporter_id
  left join auth.users ru on ru.id = r.reporter_id
  left join public.profiles op
    on op.id = case when r.reporter_id = s.mindsetter_id then s.booker_id else s.mindsetter_id end
  left join auth.users ou on ou.id = op.id
  where (p_status is null or r.status = p_status)
    and (p_reason is null or r.reason = p_reason)
    and (
      v_pattern is null
      or ru.email ilike v_pattern
      or ou.email ilike v_pattern
      or rp.username ilike v_pattern
      or op.username ilike v_pattern
      or (coalesce(rp.full_name, '') || ' ' || coalesce(rp.last_name, '')) ilike v_pattern
      or (coalesce(op.full_name, '') || ' ' || coalesce(op.last_name, '')) ilike v_pattern
      or coalesce(s.topic, '') ilike v_pattern
    )
  order by (r.status = 'open') desc, r.created_at desc
  limit greatest(1, least(coalesce(p_limit, 50), 1000))
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

comment on function public.staff_list_session_reports(text, text, text, int, int) is
  'Admin -> Reports: session reports with session basics, reporter and the other participant (name, username, email), search / status / reason filters, open first then newest, paging and a window total. Admin only (42501), authenticated only.';

revoke all on function public.staff_list_session_reports(text, text, text, int, int) from public, anon;
grant execute on function public.staff_list_session_reports(text, text, text, int, int) to authenticated;

create or replace function public.staff_list_session_reviews(
  p_search text    default null,
  p_hidden boolean default null,
  p_rating int     default null,
  p_limit  int     default 50,
  p_offset int     default 0
)
returns table (
  id                  uuid,
  session_id          uuid,
  rating              int,
  body                text,
  is_hidden           boolean,
  hidden_reason       text,
  hidden_by           uuid,
  hidden_at           timestamptz,
  created_at          timestamptz,
  author_id           uuid,
  author_name         text,
  author_username     text,
  author_email        text,
  mindsetter_id       uuid,
  mindsetter_name     text,
  mindsetter_username text,
  mindsetter_email    text,
  total_count         bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_pattern text;
begin
  if auth.uid() is null or not public.is_admin(auth.uid()) then
    raise exception 'admin only' using errcode = '42501';
  end if;

  v_pattern := case
    when p_search is null or btrim(p_search) = '' then null
    else '%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%'
  end;

  return query
  select
    rv.id,
    rv.session_id,
    rv.rating,
    rv.body::text,
    rv.is_hidden,
    rv.hidden_reason::text,
    rv.hidden_by,
    rv.hidden_at,
    rv.created_at,
    a.id,
    public.session_display_name(a.full_name, a.last_name, a.username),
    a.username::text,
    au.email::text,
    m.id,
    public.session_display_name(m.full_name, m.last_name, m.username),
    m.username::text,
    mu.email::text,
    count(*) over ()
  from public.session_reviews rv
  left join public.profiles a on a.id = rv.author_id
  left join auth.users au on au.id = rv.author_id
  left join public.profiles m on m.id = rv.mindsetter_id
  left join auth.users mu on mu.id = rv.mindsetter_id
  where (p_hidden is null or rv.is_hidden = p_hidden)
    and (p_rating is null or rv.rating = p_rating)
    and (
      v_pattern is null
      or au.email ilike v_pattern
      or mu.email ilike v_pattern
      or a.username ilike v_pattern
      or m.username ilike v_pattern
      or (coalesce(a.full_name, '') || ' ' || coalesce(a.last_name, '')) ilike v_pattern
      or (coalesce(m.full_name, '') || ' ' || coalesce(m.last_name, '')) ilike v_pattern
      or coalesce(rv.body, '') ilike v_pattern
    )
  order by rv.created_at desc
  limit greatest(1, least(coalesce(p_limit, 50), 1000))
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

comment on function public.staff_list_session_reviews(text, boolean, int, int, int) is
  'Admin -> Reviews: session reviews with author and Mindsetter (name, username, email), search / hidden / rating filters, newest first, paging and a window total. Admin only (42501), authenticated only.';

revoke all on function public.staff_list_session_reviews(text, boolean, int, int, int) from public, anon;
grant execute on function public.staff_list_session_reviews(text, boolean, int, int, int) to authenticated;

-- admin_cancel_session ---------------------------------------------------------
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
  'Admin: cancel a requested/scheduled session with a required reason (<=500): sets cancelled/cancelled_at/cancelled_by/cancel_reason, clears meet_url, withdraws pending time proposals, notifies both participants (session_cancelled, byMindsetis = true) and logs session.cancel. Returns the data the server needs to send the e-mails. Admin only, authenticated only.';

revoke all on function public.admin_cancel_session(uuid, text) from public, anon;
grant execute on function public.admin_cancel_session(uuid, text) to authenticated;

-- admin_resolve_session_reports --------------------------------------------------
create or replace function public.admin_resolve_session_reports(
  p_session uuid,
  p_outcome text,
  p_note    text
)
returns table (
  session_id    uuid,
  mindsetter_id uuid,
  booker_id     uuid,
  outcome       text,
  reporter_ids  uuid[]
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor    uuid := auth.uid();
  v_note     text := nullif(btrim(coalesce(p_note, '')), '');
  s          public.sessions%rowtype;
  v_reporters uuid[];
  v_uid      uuid;
begin
  if v_actor is null or not public.is_admin(v_actor) then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_outcome is null or p_outcome not in ('took_place', 'did_not_take_place') then
    raise exception 'invalid outcome' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 1000 then
    raise exception 'note too long (max 1000 characters)' using errcode = '22023';
  end if;

  select * into s from public.sessions where public.sessions.id = p_session for update;
  if not found then
    raise exception 'session not found' using errcode = 'P0002';
  end if;
  if s.status <> 'disputed' then
    raise exception 'session is not disputed' using errcode = '23514';
  end if;

  with u as (
    update public.session_reports r
    set status = 'resolved',
        outcome = p_outcome,
        resolution_note = v_note,
        resolved_by = v_actor,
        resolved_at = now()
    where r.session_id = p_session and r.status = 'open'
    returning r.reporter_id
  )
  select coalesce(array_agg(reporter_id), '{}') into v_reporters from u;

  if p_outcome = 'took_place' then
    update public.sessions set status = 'completed' where public.sessions.id = p_session;
  else
    update public.sessions
    set status = 'cancelled',
        cancelled_at = now(),
        cancelled_by = v_actor,
        cancel_reason = 'Did not take place (reviewed by Mindsetis)',
        meet_url = null
    where public.sessions.id = p_session;

    update public.session_reviews
    set is_hidden = true,
        hidden_reason = 'Session did not take place',
        hidden_by = v_actor,
        hidden_at = now()
    where session_reviews.session_id = p_session and not is_hidden;
  end if;

  foreach v_uid in array v_reporters loop
    perform public.notify_user(
      v_uid, 'report_resolved',
      coalesce(public.session_notification_payload(p_session, v_uid), '{}'::jsonb)
        || jsonb_build_object('outcome', p_outcome),
      'report_resolved:' || p_session::text || ':' || v_uid::text
    );
  end loop;

  insert into public.staff_audit_log (actor_id, target_user_id, target_ref, action, details)
  values (
    v_actor, s.booker_id, p_session::text, 'session.report_resolve',
    jsonb_build_object(
      'outcome', p_outcome, 'note', v_note, 'reports', coalesce(array_length(v_reporters, 1), 0),
      'mindsetterId', s.mindsetter_id, 'bookerId', s.booker_id
    )
  );

  return query select p_session, s.mindsetter_id, s.booker_id, p_outcome, v_reporters;
end;
$$;

comment on function public.admin_resolve_session_reports(uuid, text, text) is
  'Admin: resolve all open reports of a disputed session. took_place -> session completed; did_not_take_place -> session cancelled (reason "Did not take place (reviewed by Mindsetis)") and its review hidden. Each reporter gets a report_resolved notification (outcome in payload); logs session.report_resolve. Returns session id, participants, outcome and reporter ids. Admin only, authenticated only.';

revoke all on function public.admin_resolve_session_reports(uuid, text, text) from public, anon;
grant execute on function public.admin_resolve_session_reports(uuid, text, text) to authenticated;

-- admin_set_review_hidden --------------------------------------------------------
create or replace function public.admin_set_review_hidden(
  p_review uuid,
  p_hidden boolean,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor  uuid := auth.uid();
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  rv       public.session_reviews%rowtype;
begin
  if v_actor is null or not public.is_admin(v_actor) then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_hidden is null then
    raise exception 'p_hidden is required' using errcode = '22023';
  end if;
  if v_reason is not null and char_length(v_reason) > 500 then
    raise exception 'reason too long (max 500 characters)' using errcode = '22023';
  end if;

  select * into rv from public.session_reviews where id = p_review for update;
  if not found then
    raise exception 'review not found' using errcode = 'P0002';
  end if;

  if p_hidden then
    update public.session_reviews
    set is_hidden = true, hidden_reason = v_reason, hidden_by = v_actor, hidden_at = now()
    where id = p_review;
  else
    update public.session_reviews
    set is_hidden = false, hidden_reason = null, hidden_by = null, hidden_at = null
    where id = p_review;
  end if;

  insert into public.staff_audit_log (actor_id, target_user_id, target_ref, action, details)
  values (
    v_actor, rv.author_id, p_review::text,
    case when p_hidden then 'review.hide' else 'review.unhide' end,
    jsonb_build_object('reason', v_reason, 'mindsetterId', rv.mindsetter_id, 'sessionId', rv.session_id)
  );
end;
$$;

comment on function public.admin_set_review_hidden(uuid, boolean, text) is
  'Admin: hide (p_hidden = true, optional reason <=500) or restore a session review; logs review.hide / review.unhide. Admin only, authenticated only.';

revoke all on function public.admin_set_review_hidden(uuid, boolean, text) from public, anon;
grant execute on function public.admin_set_review_hidden(uuid, boolean, text) to authenticated;
