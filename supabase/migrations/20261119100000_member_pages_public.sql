-- =============================================================================
-- Member pages open to guests + an admin "Hide page" switch for Members
-- =============================================================================
-- Owner's decisions 19.11.2026 (manual test of the catalog and the admin panel):
--   * "Мембера теж зроби видимим без логіну" — a Member's page (`/members/[username]`) is
--     readable by guests, like a published Mindsetter's page already is.
--   * "Public page" in the admin is a switch for EVERYONE: a hidden Member disappears from the
--     catalog and their page is seen only by themselves and the team.
--
-- Direct table reads stay as they were: `profiles_read` still lets anon read only published
-- Mindsetters. Guests get a Member page through `public_member_page(username)` below, a
-- SECURITY DEFINER function that returns ONLY the fields the page renders (never email,
-- timezone, verification deadline, onboarding state, ...).
--
-- Who is public (one rule, `catalog_member_visible`): a Member account (`account_type =
-- 'member'`), not blocked, not hidden by the team, with a confirmed email, a username, a name
-- and a photo (or the old staff photo waiver). The same rule fills the catalog's Members tab.
-- A Mindsetter whose page is not published is no longer listed under Members either: with
-- auto-publication on, an unpublished Mindsetter page is one the team hid on purpose.
--
-- Also replaced here, bodies copied from 20261114120000 / 20261114170000 with one change each:
--   * audit_staff_change()        — logs page_hidden as user.unpublish / user.publish;
--   * audit_staff_profile_edit()  — skips page_hidden (logged above, not a content edit);
--   * staff_list_users()          — `is_public` / `p_published` mean "page visible" for Members
--     too (not hidden), so the users list and its "Page" filter cover both types;
--   * catalog_visible_people()    — the Members tab uses the rule above.
--
-- Do not edit after it has been applied — add a new migration instead.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. profiles.page_hidden — staff-only switch
-- -----------------------------------------------------------------------------
alter table public.profiles
  add column if not exists page_hidden boolean not null default false;

comment on column public.profiles.page_hidden is
  'Staff-only: true = the team hid this Member''s page (admin "Hide page"). Hidden Members are not in the catalog and their /members page is visible only to themselves and staff. Mindsetter pages use mindsetter_profiles.is_public instead. Guarded by guard_profiles_page_hidden.';

create or replace function public.guard_profiles_page_hidden()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_staff(auth.uid()) or auth.role() = 'service_role' then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.page_hidden := false;
    return new;
  end if;

  if new.page_hidden is distinct from old.page_hidden then
    raise exception 'Only staff may change profiles.page_hidden';
  end if;

  return new;
end;
$$;

comment on function public.guard_profiles_page_hidden() is
  'BEFORE INSERT/UPDATE guard on profiles: non-staff/non-service-role callers may never set page_hidden (forced to false on INSERT, rejected on UPDATE). Staff (is_staff(auth.uid())) and the service role bypass.';

revoke all on function public.guard_profiles_page_hidden() from public, anon, authenticated;

drop trigger if exists guard_profiles_page_hidden on public.profiles;
create trigger guard_profiles_page_hidden
  before insert or update on public.profiles
  for each row execute function public.guard_profiles_page_hidden();

-- -----------------------------------------------------------------------------
-- 2. catalog_member_visible(id) — the one "public Member" rule (internal)
-- -----------------------------------------------------------------------------
create or replace function public.catalog_member_visible(profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.id = profile_id
      and p.account_type = 'member'
      and p.is_blocked = false
      and p.page_hidden = false
      and u.email_confirmed_at is not null
      and btrim(coalesce(p.full_name, '')) <> ''
      and coalesce(p.username, '') <> ''
      and (coalesce(p.avatar_url, '') <> '' or p.photo_requirement_waived = true)
  );
$$;

comment on function public.catalog_member_visible(uuid) is
  'True iff the profile is a publicly visible Member: account_type member, not blocked, not hidden by staff (page_hidden), confirmed email, username, name and a photo (or staff photo waiver). Shared by catalog_visible_people (Members tab) and public_member_page. Internal: execute revoked from clients.';

revoke all on function public.catalog_member_visible(uuid) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. public_member_page(username) — a Member's page fields, guests included
-- -----------------------------------------------------------------------------
create or replace function public.public_member_page(p_username text)
returns table (
  username text,
  full_name text,
  last_name text,
  avatar_url text,
  bio text,
  about text,
  role text,
  company text,
  country text,
  city text,
  region_name text,
  languages text[],
  interests text[],
  socials jsonb,
  verification_status text,
  industries text[],
  industry_custom text,
  industry_custom_status text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.username::text,
    p.full_name::text,
    p.last_name::text,
    p.avatar_url::text,
    p.bio::text,
    p.about::text,
    p.role::text,
    p.company::text,
    p.country::text,
    p.city::text,
    p.region_name::text,
    p.languages,
    p.interests,
    p.socials::jsonb,
    p.verification_status::text,
    coalesce(p.industries, '{}'::text[]),
    -- A free-text industry leaves only once the team approved it.
    case when p.industry_custom_status = 'approved' then p.industry_custom::text else null end,
    case when p.industry_custom_status = 'approved' then 'approved' else null end
  from public.profiles p
  where p.username = left(btrim(coalesce(p_username, '')), 100)
    and public.catalog_member_visible(p.id)
  limit 1;
$$;

comment on function public.public_member_page(text) is
  'A publicly visible Member''s page (catalog_member_visible), by username, with ONLY the fields /members/[username] renders; industry_custom only when approved. Lets guests open Member pages without opening profiles to anon (owner''s decision 19.11.2026).';

revoke all on function public.public_member_page(text) from public;
grant execute on function public.public_member_page(text) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- 4. catalog_visible_people — Members tab uses the shared rule
-- -----------------------------------------------------------------------------
create or replace function public.catalog_visible_people(p_kind text)
returns table (
  id uuid,
  username text,
  full_name text,
  last_name text,
  avatar_url text,
  role text,
  company text,
  city text,
  region_name text,
  country text,
  country_code text,
  industries text[],
  industry_custom text,
  languages text[],
  interests text[],
  topics text[],
  is_verified boolean,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.id,
    p.username::text,
    btrim(p.full_name),
    p.last_name,
    p.avatar_url,
    p.role,
    p.company,
    p.city,
    p.region_name,
    p.country,
    p.country_code::text,
    coalesce(p.industries, '{}'::text[]),
    case when p.industry_custom_status = 'approved' then p.industry_custom else null end,
    coalesce(p.languages, '{}'::text[]),
    coalesce(p.interests, '{}'::text[]),
    case
      when p_kind = 'mindsetter'
        and mp.help_with is not null
        and jsonb_typeof(mp.help_with) = 'array'
      then coalesce(
        (
          select array_agg(btrim(e.elem ->> 'title') order by e.ord)
          from jsonb_array_elements(mp.help_with) with ordinality as e(elem, ord)
          where jsonb_typeof(e.elem) = 'object'
            and btrim(coalesce(e.elem ->> 'title', '')) <> ''
        ),
        '{}'::text[]
      )
      else '{}'::text[]
    end,
    (p.verification_status = 'verified'),
    p.created_at
  from public.profiles p
  join auth.users u on u.id = p.id
  left join public.mindsetter_profiles mp on mp.id = p.id
  where p_kind in ('mindsetter', 'member')
    and p.is_blocked = false
    and u.email_confirmed_at is not null
    and btrim(coalesce(p.full_name, '')) <> ''
    and coalesce(p.username, '') <> ''
    and (coalesce(p.avatar_url, '') <> '' or p.photo_requirement_waived = true)
    and (
      (p_kind = 'mindsetter' and public.is_public_mindsetter(p.id))
      or (p_kind = 'member' and p.account_type = 'member' and p.page_hidden = false)
    );
$$;

comment on function public.catalog_visible_people(text) is
  'Internal helper for catalog_people / catalog_countries: the people visible in one catalog tab (''mindsetter'' = published Mindsetter pages | ''member'' = Member accounts not hidden by staff, same rule as catalog_member_visible) with the card fields. Execute is revoked from clients; only the public definer functions call it. Members rule since 20261119100000.';

revoke all on function public.catalog_visible_people(text) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 5. audit_staff_change() — + page_hidden (copied from 20261114120000)
-- -----------------------------------------------------------------------------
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
    -- A Member's page hidden / shown by the team: same log actions as a Mindsetter's page.
    if new.page_hidden is distinct from old.page_hidden then
      insert into public.staff_audit_log (actor_id, target_user_id, action)
      values (v_actor, new.id, case when new.page_hidden then 'user.unpublish' else 'user.publish' end);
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
  'AFTER UPDATE trigger on profiles / mindsetter_profiles / ambassador_applications: when a staff session changes a moderated column (verification_status, is_blocked, photo_requirement_waived, page_hidden, industry_custom_status → approved/rejected, is_public, ambassador status), writes a staff_audit_log row in the same transaction. Non-staff updates are ignored.';

revoke all on function public.audit_staff_change() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 6. audit_staff_profile_edit() — skip page_hidden (copied from 20261114170000)
-- -----------------------------------------------------------------------------
create or replace function public.audit_staff_profile_edit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor  uuid := auth.uid();
  v_skip    text[];
  v_fields  text[];
  v_details jsonb;
begin
  -- Members editing their own profile (and staff editing their OWN) log nothing.
  if v_actor is null or v_actor = new.id or not public.is_staff(v_actor) then
    return new;
  end if;

  if tg_table_name = 'profiles' then
    v_skip := array[
      'updated_at', 'created_at', 'account_type', 'onboarding_step',
      'verification_status', 'verification_deadline', 'access_restricted',
      'is_blocked', 'photo_requirement_waived', 'industry_custom_status', 'page_hidden'
    ];
  else
    v_skip := array['updated_at', 'created_at', 'onboarding_step', 'is_public'];
  end if;

  select array_agg(n.key order by n.key)
    into v_fields
    from jsonb_each(to_jsonb(new)) as n
    join jsonb_each(to_jsonb(old)) as o on o.key = n.key
   where n.value is distinct from o.value
     and not (n.key = any (v_skip));

  if v_fields is null then
    return new;
  end if;

  v_details := jsonb_build_object('table', tg_table_name, 'fields', to_jsonb(v_fields));
  -- The nickname is the public URL (`/members/{username}`, `/mindsetters/{username}`) and
  -- old links stop working when it changes, so that one change keeps its old and new value.
  -- Read through jsonb: `mindsetter_profiles` rows have no `username` field.
  if 'username' = any (v_fields) then
    v_details := v_details || jsonb_build_object(
      'username',
      jsonb_build_object('from', to_jsonb(old) ->> 'username', 'to', to_jsonb(new) ->> 'username')
    );
  end if;

  insert into public.staff_audit_log (actor_id, target_user_id, action, details)
  values (v_actor, new.id, 'user.profile_edit', v_details);
  return new;
end;
$$;

comment on function public.audit_staff_profile_edit() is
  'AFTER UPDATE trigger on profiles / mindsetter_profiles: when a staff member changes content columns of SOMEONE ELSE''s row (admin profile editing, 14.11.2026), writes one staff_audit_log row user.profile_edit with the changed column names (plus old/new username when the nickname changed). Moderation columns (incl. page_hidden since 20261119100000) are skipped — audit_staff_change() logs those.';

revoke all on function public.audit_staff_profile_edit() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 7. staff_list_users — "page visible" covers Members (copied from 20261114120000)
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
    -- "Page visible": a Mindsetter's published page, or a Member not hidden by the team.
    case
      when p.account_type = 'mindsetter' then coalesce(mp.is_public, false)
      else not p.page_hidden
    end,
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
    and (
      p_published is null
      or (
        case
          when p.account_type = 'mindsetter' then coalesce(mp.is_public, false)
          else not p.page_hidden
        end
      ) = p_published
    )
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
  'Admin panel user directory: profiles + auth.users email/last sign-in + page visibility (Mindsetter: published page; Member: not hidden by staff, since 20261119100000) + staff role, with search/filters/paging and a window total. SECURITY DEFINER because auth.users is not readable through RLS; raises 42501 for anyone who is not an admin. Executable by authenticated only.';
