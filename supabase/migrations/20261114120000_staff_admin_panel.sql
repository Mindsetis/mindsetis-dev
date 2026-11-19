-- =============================================================================
-- Admin panel, step 1 (14.11.2026) — "people moderation" back office.
--
-- The back office reads and writes through the caller's own session: every table it touches
-- already has `is_staff(auth.uid())` RLS policies (profiles / mindsetter_profiles /
-- ambassador_applications / leads / newsletter_emails / homepage_waitlist), and the guard
-- triggers on profiles / mindsetter_profiles let staff through. One role for now: `admin`
-- (owner's decision). This migration adds:
--
--   0. `is_admin(uid)` — like `is_staff`, but only the `admin` role. Everything NEW here is
--      admin-only, so a future `moderator` row cannot read emails or the log by default.
--   1. `staff_audit_log` — who in the team changed what, and when. Written ONLY by the
--      database (the trigger below and `admin_set_role`), never by a client: no INSERT /
--      UPDATE / DELETE policy at all, so a row can't be forged, edited or removed via the API.
--   2. `audit_staff_change()` trigger — logs every staff change of a moderated column
--      (verification, block, photo waiver, own-industry status, page publication, ambassador
--      application status) in the SAME transaction as the change, whichever path made it
--      (the panel or a direct API call).
--   3. `staff_list_users(...)` — the user directory with each person's EMAIL and last sign-in,
--      which live in `auth.users` and are not reachable through RLS. SECURITY DEFINER,
--      admin-only, callable by `authenticated` only.
--   4. `admin_set_role(...)` — grant / revoke the admin role in one locked transaction (no
--      "two admins revoke each other and nobody is left" race), with its own log row.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. is_admin(uuid)
-- -----------------------------------------------------------------------------
create or replace function public.is_admin(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.staff_roles sr where sr.user_id = uid and sr.role = 'admin'
  );
$$;

comment on function public.is_admin(uuid) is
  'True if uid has the admin role in staff_roles (moderators excluded). security definer + pinned search_path, safe inside RLS policies. Used by the admin panel objects (staff_audit_log, staff_list_users, admin_set_role).';

-- -----------------------------------------------------------------------------
-- 1. staff_audit_log
-- -----------------------------------------------------------------------------
create table if not exists public.staff_audit_log (
  id              uuid primary key default gen_random_uuid(),
  actor_id        uuid references auth.users (id) on delete set null,
  target_user_id  uuid references auth.users (id) on delete set null,
  -- A non-user target (e.g. an ambassador application id), when there is one.
  target_ref      text check (target_ref is null or char_length(target_ref) <= 120),
  action          text not null check (action ~ '^[a-z][a-z_.]{0,63}$'),
  details         jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

comment on table public.staff_audit_log is
  'Back-office audit trail (admin panel step 1, 14.11.2026): one row per staff change — verify, publish, block, photo waiver, own-industry decision, role change, ambassador status. Written only by audit_staff_change() and admin_set_role() (security definer); admins read it; no client INSERT/UPDATE/DELETE at all.';

create index if not exists staff_audit_log_created_at_idx
  on public.staff_audit_log (created_at desc);
create index if not exists staff_audit_log_target_user_idx
  on public.staff_audit_log (target_user_id, created_at desc);

create trigger set_staff_audit_log_updated_at
  before update on public.staff_audit_log
  for each row execute function public.set_updated_at();

alter table public.staff_audit_log enable row level security;

create policy "staff_audit_log_select_admin" on public.staff_audit_log
  for select to authenticated
  using (public.is_admin(auth.uid()));

-- Intentionally no INSERT / UPDATE / DELETE policy: only the database writes the log.

-- -----------------------------------------------------------------------------
-- 2. audit_staff_change() — log staff changes of moderated columns, same transaction
-- -----------------------------------------------------------------------------
-- Fires on every UPDATE of the three tables but returns at once unless the session belongs to
-- staff, so members editing their own profiles pay one indexed lookup and log nothing (a
-- member's own edit that resets their industry to "pending" is not a staff decision).
create or replace function public.audit_staff_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
begin
  if v_actor is null or not public.is_staff(v_actor) then
    return new;
  end if;

  if tg_table_name = 'profiles' then
    if new.verification_status is distinct from old.verification_status then
      insert into public.staff_audit_log (actor_id, target_user_id, action, details)
      values (
        v_actor, new.id,
        case when new.verification_status = 'verified' then 'user.verify' else 'user.unverify' end,
        jsonb_build_object('from', old.verification_status, 'to', new.verification_status)
      );
    end if;
    if new.is_blocked is distinct from old.is_blocked then
      insert into public.staff_audit_log (actor_id, target_user_id, action)
      values (v_actor, new.id, case when new.is_blocked then 'user.block' else 'user.unblock' end);
    end if;
    if new.photo_requirement_waived is distinct from old.photo_requirement_waived then
      insert into public.staff_audit_log (actor_id, target_user_id, action)
      values (
        v_actor, new.id,
        case when new.photo_requirement_waived then 'user.photo_waive' else 'user.photo_require' end
      );
    end if;
    if new.industry_custom_status is distinct from old.industry_custom_status
       and new.industry_custom_status in ('approved', 'rejected') then
      insert into public.staff_audit_log (actor_id, target_user_id, action, details)
      values (
        v_actor, new.id,
        case when new.industry_custom_status = 'approved'
          then 'user.industry_approve' else 'user.industry_reject' end,
        jsonb_build_object('industry', coalesce(new.industry_custom, ''))
      );
    end if;
  elsif tg_table_name = 'mindsetter_profiles' then
    if new.is_public is distinct from old.is_public then
      insert into public.staff_audit_log (actor_id, target_user_id, action)
      values (v_actor, new.id, case when new.is_public then 'user.publish' else 'user.unpublish' end);
    end if;
  elsif tg_table_name = 'ambassador_applications' then
    if new.status is distinct from old.status then
      insert into public.staff_audit_log (actor_id, target_user_id, target_ref, action, details)
      values (
        v_actor, new.user_id, new.id::text, 'ambassador.status',
        jsonb_build_object('from', old.status, 'status', new.status, 'email', new.email)
      );
    end if;
  end if;

  return new;
end;
$$;

comment on function public.audit_staff_change() is
  'AFTER UPDATE trigger on profiles / mindsetter_profiles / ambassador_applications: when a staff session changes a moderated column (verification_status, is_blocked, photo_requirement_waived, industry_custom_status → approved/rejected, is_public, ambassador status), writes a staff_audit_log row in the same transaction. Non-staff updates are ignored.';

revoke all on function public.audit_staff_change() from public, anon, authenticated;

create trigger audit_staff_change_profiles
  after update on public.profiles
  for each row execute function public.audit_staff_change();

create trigger audit_staff_change_mindsetter_profiles
  after update on public.mindsetter_profiles
  for each row execute function public.audit_staff_change();

create trigger audit_staff_change_ambassador_applications
  after update on public.ambassador_applications
  for each row execute function public.audit_staff_change();

-- -----------------------------------------------------------------------------
-- 3. staff_list_users — user directory with email (auth.users), admins only
-- -----------------------------------------------------------------------------
create or replace function public.staff_list_users(
  p_search       text    default null,
  p_account_type text    default null,
  p_verification text    default null,
  p_published    boolean default null,
  p_blocked      boolean default null,
  p_industry_pending boolean default null,
  p_user_id      uuid    default null,
  p_limit        int     default 50,
  p_offset       int     default 0
)
returns table (
  id                       uuid,
  email                    text,
  username                 text,
  full_name                text,
  last_name                text,
  avatar_url               text,
  company                  text,
  role                     text,
  account_type             text,
  verification_status      text,
  is_blocked               boolean,
  is_public                boolean,
  onboarding_step          int,
  industry_custom          text,
  industry_custom_status   text,
  photo_requirement_waived boolean,
  staff_role               text,
  created_at               timestamptz,
  last_sign_in_at          timestamptz,
  total_count              bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_pattern text;
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'admin only' using errcode = '42501';
  end if;

  -- Escape LIKE wildcards so a search for "50%" or "a_b" means exactly that.
  v_pattern := case
    when p_search is null or btrim(p_search) = '' then null
    else '%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%'
  end;

  return query
  select
    p.id,
    u.email::text,
    p.username::text,
    p.full_name::text,
    p.last_name::text,
    p.avatar_url::text,
    p.company::text,
    p.role::text,
    p.account_type::text,
    p.verification_status::text,
    p.is_blocked,
    coalesce(mp.is_public, false),
    p.onboarding_step::int,
    p.industry_custom::text,
    p.industry_custom_status::text,
    coalesce(p.photo_requirement_waived, false),
    sr.role::text,
    p.created_at,
    u.last_sign_in_at,
    count(*) over ()
  from public.profiles p
  join auth.users u on u.id = p.id
  left join public.mindsetter_profiles mp on mp.id = p.id
  left join public.staff_roles sr on sr.user_id = p.id
  where (p_user_id is null or p.id = p_user_id)
    and (
      v_pattern is null
      or u.email ilike v_pattern
      or p.username ilike v_pattern
      or (coalesce(p.full_name, '') || ' ' || coalesce(p.last_name, '')) ilike v_pattern
      or coalesce(p.company, '') ilike v_pattern
    )
    and (p_account_type is null or p.account_type = p_account_type)
    and (p_verification is null or p.verification_status = p_verification)
    and (p_published is null or coalesce(mp.is_public, false) = p_published)
    and (p_blocked is null or p.is_blocked = p_blocked)
    and (
      p_industry_pending is null
      or p_industry_pending = (p.industry_custom is not null and p.industry_custom_status = 'pending')
    )
  order by p.created_at desc
  limit greatest(1, least(coalesce(p_limit, 50), 200))
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

comment on function public.staff_list_users(text, text, text, boolean, boolean, boolean, uuid, int, int) is
  'Admin panel user directory: profiles + auth.users email/last sign-in + publication + staff role, with search/filters/paging and a window total. SECURITY DEFINER because auth.users is not readable through RLS; raises 42501 for anyone who is not an admin. Executable by authenticated only.';

revoke all on function public.staff_list_users(text, text, text, boolean, boolean, boolean, uuid, int, int)
  from public, anon;
grant execute on function public.staff_list_users(text, text, text, boolean, boolean, boolean, uuid, int, int)
  to authenticated;

-- -----------------------------------------------------------------------------
-- 4. admin_set_role — grant / revoke the admin role, atomically and logged
-- -----------------------------------------------------------------------------
-- staff_roles keeps NO client write policy (self-escalation must stay impossible); this is the
-- one door, and it checks the caller is an admin itself. The admin rows are locked FOR UPDATE
-- first, so two concurrent revokes queue up and the second one sees the real count — the last
-- admin can never be removed. Only the 'admin' role is touched (a moderator row, if one ever
-- exists, is neither promoted nor deleted here by accident).
create or replace function public.admin_set_role(p_user_id uuid, p_admin boolean)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor  uuid := auth.uid();
  v_prev   text;
  v_admins int;
begin
  if v_actor is null or not public.is_admin(v_actor) then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'user not found' using errcode = 'P0002';
  end if;

  perform 1 from public.staff_roles where role = 'admin' for update;
  select role into v_prev from public.staff_roles where user_id = p_user_id;

  if p_admin then
    if v_prev = 'admin' then
      return 'unchanged';
    end if;
    if v_prev is not null then
      raise exception 'user already has another team role' using errcode = '23514';
    end if;
    insert into public.staff_roles (user_id, role) values (p_user_id, 'admin');
  else
    if p_user_id = v_actor then
      raise exception 'cannot remove your own admin role' using errcode = '42501';
    end if;
    if v_prev is distinct from 'admin' then
      return 'unchanged';
    end if;
    select count(*) into v_admins from public.staff_roles where role = 'admin';
    if v_admins <= 1 then
      raise exception 'at least one admin must remain' using errcode = '23514';
    end if;
    delete from public.staff_roles where user_id = p_user_id and role = 'admin';
  end if;

  insert into public.staff_audit_log (actor_id, target_user_id, action, details)
  values (
    v_actor, p_user_id,
    case when p_admin then 'user.admin_grant' else 'user.admin_revoke' end,
    jsonb_build_object('from_role', v_prev, 'to_role', case when p_admin then 'admin' end)
  );
  return 'changed';
end;
$$;

comment on function public.admin_set_role(uuid, boolean) is
  'Admin panel: grant (p_admin = true) or revoke the admin role. Caller must be an admin; locks the admin rows so the last admin can never be removed; refuses self-revoke; only touches role = admin; writes its own staff_audit_log row. Executable by authenticated only.';

revoke all on function public.admin_set_role(uuid, boolean) from public, anon;
grant execute on function public.admin_set_role(uuid, boolean) to authenticated;
