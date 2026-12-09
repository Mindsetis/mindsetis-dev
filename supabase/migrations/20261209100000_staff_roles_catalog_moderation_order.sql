-- =============================================================================
-- Staff roles (admin / manager / moderator), moderation before the catalog and
-- the admin-controlled order on the /explore "All" tab (09.12.2026).
--
--   A. Standard team roles. staff_roles.role gets 'manager'. Two new helpers,
--      staff_role_of(uid) and staff_can(uid, perm), carry the permission matrix:
--        team.manage                                  admin
--        admin.access, users.view, users.moderate,
--        sessions.view, reports.resolve,
--        reviews.moderate                             admin, manager, moderator
--        users.manage, users.export, sessions.manage,
--        requests.manage, contacts.view, site.edit,
--        audit.view                                   admin, manager
--      is_admin() and is_staff() are unchanged. The admin-panel functions and policies
--      that used is_admin()/is_staff() for sensitive data now check the permission.
--      admin_set_role(uuid, boolean) becomes admin_set_role(uuid, text) (any team role or
--      null = remove).
--   B. Moderation before the catalog. profiles.catalog_status ('pending' | 'approved' |
--      'rejected', every existing profile backfilled to 'approved'). Only 'approved' people
--      are in catalog_visible_people; a 'rejected' page is hidden from everyone but the owner
--      and staff (is_public_mindsetter, public_member_page). admin_review_profile() decides,
--      audits and notifies (and returns the person's contact data for the decision email);
--      staff_list_users() gets catalog_status / catalog_ready and a filter;
--      staff_catalog_pending_count() feeds the admin badge. "Verified" (document check) is
--      a separate thing and is not touched.
--   C. catalog_pins + admin_set_catalog_pins / staff_list_catalog_pins; catalog_people()
--      gets p_pinned_first for the "All" tab previews.
--
-- Idempotent: safe to re-run via `npm run db:push`.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- A1. staff_roles.role: admin | manager | moderator
-- -----------------------------------------------------------------------------
alter table public.staff_roles drop constraint if exists staff_roles_role_check;
alter table public.staff_roles
  add constraint staff_roles_role_check check (role in ('admin', 'manager', 'moderator'));

-- -----------------------------------------------------------------------------
-- A2. staff_role_of / staff_can
-- -----------------------------------------------------------------------------
create or replace function public.staff_role_of(uid uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select sr.role::text from public.staff_roles sr where sr.user_id = uid limit 1;
$$;

comment on function public.staff_role_of(uuid) is
  'The team role of uid (admin | manager | moderator) or null for a non-staff user / null uid. security definer + pinned search_path, safe inside RLS policies.';

create or replace function public.staff_can(uid uuid, perm text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (
      select
        case sr.role
          when 'admin' then perm in (
            'team.manage',
            'admin.access', 'users.view', 'users.moderate', 'sessions.view', 'reports.resolve',
            'reviews.moderate',
            'users.manage', 'users.export', 'sessions.manage', 'requests.manage', 'contacts.view',
            'site.edit', 'audit.view'
          )
          when 'manager' then perm in (
            'admin.access', 'users.view', 'users.moderate', 'sessions.view', 'reports.resolve',
            'reviews.moderate',
            'users.manage', 'users.export', 'sessions.manage', 'requests.manage', 'contacts.view',
            'site.edit', 'audit.view'
          )
          when 'moderator' then perm in (
            'admin.access', 'users.view', 'users.moderate', 'sessions.view', 'reports.resolve',
            'reviews.moderate'
          )
          else false
        end
      from public.staff_roles sr
      where sr.user_id = uid
      limit 1
    ),
    false
  );
$$;

comment on function public.staff_can(uuid, text) is
  'Permission matrix of the team roles. team.manage = admin; admin.access/users.view/users.moderate/sessions.view/reports.resolve/reviews.moderate = admin, manager, moderator; users.manage/users.export/sessions.manage/requests.manage/contacts.view/site.edit/audit.view = admin, manager. Unknown permission, null uid or non-staff = false. security definer + pinned search_path, safe inside RLS policies.';

revoke all on function public.staff_role_of(uuid) from public;
revoke all on function public.staff_can(uuid, text) from public;
grant execute on function public.staff_role_of(uuid) to anon, authenticated, service_role;
grant execute on function public.staff_can(uuid, text) to anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- B1. profiles: catalog moderation columns (backfill = approved, then default = pending)
-- -----------------------------------------------------------------------------
-- Added with default 'approved' / now() so every EXISTING row is backfilled without an UPDATE
-- (no updated_at churn, no trigger side effects), then the defaults are switched for new rows.
alter table public.profiles
  add column if not exists catalog_status text not null default 'approved'
    check (catalog_status in ('pending', 'approved', 'rejected')),
  add column if not exists catalog_reviewed_at timestamptz default now(),
  add column if not exists catalog_reviewed_by uuid references auth.users(id) on delete set null,
  add column if not exists catalog_review_note text
    check (char_length(catalog_review_note) <= 1000);

alter table public.profiles alter column catalog_status set default 'pending';
alter table public.profiles alter column catalog_reviewed_at drop default;

comment on column public.profiles.catalog_status is
  'Moderation before the catalog: pending (new, not in /explore) | approved | rejected (public page hidden from everyone but the owner and staff). Separate from verification_status. Staff-only: guarded by guard_profiles_page_hidden(), changed by admin_review_profile().';
comment on column public.profiles.catalog_reviewed_at is 'When staff last decided catalog_status (null while pending).';
comment on column public.profiles.catalog_reviewed_by is 'The staff user who last decided catalog_status.';
comment on column public.profiles.catalog_review_note is 'Reason shown to the person on a rejection (max 1000 chars); cleared on approve.';

create index if not exists profiles_catalog_pending_idx
  on public.profiles (created_at desc) where catalog_status = 'pending';

-- -----------------------------------------------------------------------------
-- B2. Guard: only staff / service role may set the catalog columns
-- -----------------------------------------------------------------------------
-- Body = the live TEST body of guard_profiles_page_hidden (identical to the 20261119100000
-- file) + the four catalog columns: forced to the defaults on INSERT, kept at OLD on UPDATE.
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
    new.catalog_status := 'pending';
    new.catalog_reviewed_at := null;
    new.catalog_reviewed_by := null;
    new.catalog_review_note := null;
    return new;
  end if;

  if new.page_hidden is distinct from old.page_hidden then
    raise exception 'Only staff may change profiles.page_hidden';
  end if;

  new.catalog_status := old.catalog_status;
  new.catalog_reviewed_at := old.catalog_reviewed_at;
  new.catalog_reviewed_by := old.catalog_reviewed_by;
  new.catalog_review_note := old.catalog_review_note;

  return new;
end;
$$;

comment on function public.guard_profiles_page_hidden() is
  'BEFORE INSERT/UPDATE guard on profiles: non-staff/non-service-role callers may never set page_hidden (forced to false on INSERT, rejected on UPDATE) nor the catalog moderation columns catalog_status / catalog_reviewed_at / catalog_reviewed_by / catalog_review_note (forced to pending/null on INSERT, silently kept at OLD on UPDATE). Staff (is_staff(auth.uid())) and the service role bypass.';

revoke all on function public.guard_profiles_page_hidden() from public, anon, authenticated;

-- The staff decision is logged by admin_review_profile() itself: keep it out of the generic
-- "user.profile_edit" content log (live body + the four columns in the skip list).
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
      'is_blocked', 'photo_requirement_waived', 'industry_custom_status', 'page_hidden',
      'catalog_status', 'catalog_reviewed_at', 'catalog_reviewed_by', 'catalog_review_note'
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

-- -----------------------------------------------------------------------------
-- B3-B5. Catalog visibility
-- -----------------------------------------------------------------------------
-- profile_catalog_ready: the catalog conditions WITHOUT catalog_status (so a pending person
-- is "ready" once the rest of the profile is complete). The Mindsetter branch is inlined
-- (account_type + is_public) instead of is_public_mindsetter() so a rejected person is still
-- judged on the profile alone. Internal: used by staff_list_users, staff_catalog_pending_count.
create or replace function public.profile_catalog_ready(uid uuid)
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
    left join public.mindsetter_profiles mp on mp.id = p.id
    where p.id = uid
      and p.is_blocked = false
      and u.email_confirmed_at is not null
      and btrim(coalesce(p.full_name, '')) <> ''
      and coalesce(p.username, '') <> ''
      and (coalesce(p.avatar_url, '') <> '' or p.photo_requirement_waived = true)
      and (
        (p.account_type = 'mindsetter' and coalesce(mp.is_public, false) = true)
        or (p.account_type = 'member' and p.page_hidden = false)
      )
  );
$$;

comment on function public.profile_catalog_ready(uuid) is
  'True iff the profile meets every catalog_visible_people condition except catalog_status (not blocked, confirmed email, name, username, photo or waiver, and a published Mindsetter page or a Member not hidden by staff). Internal: execute revoked from clients; used inside other security definer functions.';

revoke all on function public.profile_catalog_ready(uuid) from public, anon, authenticated;

-- is_public_mindsetter: live body + "not rejected".
create or replace function public.is_public_mindsetter(profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    join public.mindsetter_profiles mp on mp.id = p.id
    where p.id = profile_id
      and p.account_type = 'mindsetter'
      and p.is_blocked = false
      and p.catalog_status <> 'rejected'
      and mp.is_public = true
  );
$$;

-- public_member_page: live body + "not rejected".
create or replace function public.public_member_page(p_username text)
returns table (
  username text, full_name text, last_name text, avatar_url text, bio text, about text,
  role text, company text, country text, city text, region_name text,
  languages text[], interests text[], socials jsonb, verification_status text,
  industries text[], industry_custom text, industry_custom_status text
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
    and p.catalog_status <> 'rejected'
    and public.catalog_member_visible(p.id)
  limit 1;
$$;

-- catalog_visible_people: live body + catalog_status = 'approved'.
create or replace function public.catalog_visible_people(p_kind text)
returns table (
  id uuid, username text, full_name text, last_name text, avatar_url text, role text,
  company text, city text, region_name text, country text, country_code text,
  industries text[], industry_custom text, languages text[], interests text[], topics text[],
  is_verified boolean, created_at timestamptz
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
    and p.catalog_status = 'approved'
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

-- (CREATE OR REPLACE keeps the existing ACLs; re-state them so this file is self-contained.)
revoke all on function public.catalog_visible_people(text) from public, anon, authenticated;
grant execute on function public.catalog_visible_people(text) to service_role;

-- -----------------------------------------------------------------------------
-- B7. Notification types
-- -----------------------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications
  add constraint notifications_type_check check (type in (
    'session_request', 'session_accepted', 'session_declined', 'session_cancelled',
    'session_expired', 'session_starts_soon', 'time_proposed', 'time_accepted',
    'time_declined', 'time_expired', 'session_follow_up', 'review_received',
    'report_received', 'report_resolved', 'profile_verified',
    'profile_approved', 'profile_rejected'
  ));

-- -----------------------------------------------------------------------------
-- A4. admin_set_role(uuid, text): any team role, or null = remove
-- -----------------------------------------------------------------------------
drop function if exists public.admin_set_role(uuid, boolean);

create or replace function public.admin_set_role(p_user_id uuid, p_role text)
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
  if v_actor is null or not public.staff_can(v_actor, 'team.manage') then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_role is not null and p_role not in ('admin', 'manager', 'moderator') then
    raise exception 'invalid role' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'user not found' using errcode = 'P0002';
  end if;

  -- Serialise every team-role change so the last admin can never be removed concurrently.
  perform 1 from public.staff_roles where role = 'admin' for update;
  select role into v_prev from public.staff_roles where user_id = p_user_id;

  if p_role is not distinct from v_prev then
    return 'unchanged';
  end if;
  if p_user_id = v_actor then
    raise exception 'cannot change your own team role' using errcode = '42501';
  end if;

  if v_prev = 'admin' then
    select count(*) into v_admins from public.staff_roles where role = 'admin';
    if v_admins <= 1 then
      raise exception 'at least one admin must remain' using errcode = '23514';
    end if;
  end if;

  if p_role is null then
    delete from public.staff_roles where user_id = p_user_id;
  elsif v_prev is null then
    insert into public.staff_roles (user_id, role) values (p_user_id, p_role);
  else
    update public.staff_roles set role = p_role where user_id = p_user_id;
  end if;

  insert into public.staff_audit_log (actor_id, target_user_id, action, details)
  values (
    v_actor, p_user_id,
    case
      when p_role = 'admin' then 'user.admin_grant'
      when v_prev = 'admin' then 'user.admin_revoke'
      when p_role is null then 'user.role_remove'
      else 'user.role_set'
    end,
    jsonb_build_object('from_role', v_prev, 'to_role', p_role)
  );
  return 'changed';
end;
$$;

comment on function public.admin_set_role(uuid, text) is
  'Admin panel: set a user''s team role (admin | manager | moderator) or remove it (p_role null). Needs team.manage (admin only); locks the admin rows so the last admin can never be removed or demoted; refuses changing your own role; writes its own staff_audit_log row (user.admin_grant / user.admin_revoke / user.role_set / user.role_remove, details from_role/to_role). Returns changed | unchanged. Errors: 42501 forbidden, P0002 user not found, 23514 last admin, 22023 invalid role. Executable by authenticated only.';

revoke all on function public.admin_set_role(uuid, text) from public, anon;
grant execute on function public.admin_set_role(uuid, text) to authenticated;

-- -----------------------------------------------------------------------------
-- A3 + B6. staff_list_users: users.view, catalog_status / catalog_ready, p_catalog_status
-- -----------------------------------------------------------------------------
drop function if exists public.staff_list_users(text, text, text, boolean, boolean, boolean, uuid, integer, integer);

create or replace function public.staff_list_users(
  p_search text default null,
  p_account_type text default null,
  p_verification text default null,
  p_published boolean default null,
  p_blocked boolean default null,
  p_industry_pending boolean default null,
  p_user_id uuid default null,
  p_limit integer default 50,
  p_offset integer default 0,
  p_catalog_status text default null
)
returns table (
  id uuid,
  email text,
  username text,
  full_name text,
  last_name text,
  avatar_url text,
  company text,
  role text,
  account_type text,
  verification_status text,
  is_blocked boolean,
  is_public boolean,
  onboarding_step integer,
  industry_custom text,
  industry_custom_status text,
  photo_requirement_waived boolean,
  staff_role text,
  created_at timestamptz,
  last_sign_in_at timestamptz,
  total_count bigint,
  catalog_status text,
  catalog_ready boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_pattern text;
begin
  if not public.staff_can(auth.uid(), 'users.view') then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_catalog_status is not null and p_catalog_status not in ('pending', 'approved', 'rejected') then
    raise exception 'invalid catalog status' using errcode = '22023';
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
    count(*) over (),
    p.catalog_status::text,
    public.profile_catalog_ready(p.id)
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
    and (
      p_catalog_status is null
      or (p_catalog_status = 'pending' and p.catalog_status = 'pending' and public.profile_catalog_ready(p.id))
      or (p_catalog_status <> 'pending' and p.catalog_status = p_catalog_status)
    )
  order by p.created_at desc
  limit greatest(1, least(coalesce(p_limit, 50), 200))
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

comment on function public.staff_list_users(text, text, text, boolean, boolean, boolean, uuid, integer, integer, text) is
  'Admin panel user directory: profiles + auth.users email/last sign-in + publication + staff role + catalog moderation (catalog_status, catalog_ready), with search/filters/paging and a window total. p_catalog_status = ''pending'' means pending AND catalog_ready. SECURITY DEFINER because auth.users is not readable through RLS; raises 42501 unless the caller has users.view. Executable by authenticated only.';

revoke all on function public.staff_list_users(text, text, text, boolean, boolean, boolean, uuid, integer, integer, text) from public, anon;
grant execute on function public.staff_list_users(text, text, text, boolean, boolean, boolean, uuid, integer, integer, text) to authenticated;

-- -----------------------------------------------------------------------------
-- B7. admin_review_profile
-- -----------------------------------------------------------------------------
-- Returns {previous, current, email, full_name, last_name, username, account_type}: the
-- contact data lets the Server Action email the decision without a service-role client.
create or replace function public.admin_review_profile(
  p_user_id uuid,
  p_decision text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_note  text := nullif(btrim(coalesce(p_note, '')), '');
  v_new_note text;
  p       public.profiles%rowtype;
  v_email text;
  v_prev  jsonb;
  v_curr  jsonb;
  v_who   jsonb;
begin
  if v_actor is null or not public.staff_can(v_actor, 'users.moderate') then
    raise exception 'staff only' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('approved', 'rejected') then
    raise exception 'invalid decision' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 1000 then
    raise exception 'note too long (max 1000 characters)' using errcode = '22023';
  end if;
  if p_user_id = v_actor then
    raise exception 'cannot review your own profile' using errcode = '42501';
  end if;

  select * into p from public.profiles where id = p_user_id for update;
  if not found then
    raise exception 'user not found' using errcode = 'P0002';
  end if;
  select u.email::text into v_email from auth.users u where u.id = p_user_id;

  v_who := jsonb_build_object(
    'email', v_email, 'full_name', p.full_name, 'last_name', p.last_name,
    'username', p.username, 'account_type', p.account_type
  );
  v_new_note := case when p_decision = 'rejected' then v_note else null end;

  v_prev := jsonb_build_object(
    'status', p.catalog_status, 'reviewedAt', p.catalog_reviewed_at,
    'reviewedBy', p.catalog_reviewed_by, 'note', p.catalog_review_note
  );

  -- Same decision and note again (double click): nothing to change, log or send.
  if p.catalog_status = p_decision and p.catalog_review_note is not distinct from v_new_note then
    return jsonb_build_object('previous', v_prev, 'current', v_prev) || v_who;
  end if;

  update public.profiles
  set catalog_status = p_decision,
      catalog_reviewed_at = now(),
      catalog_reviewed_by = v_actor,
      catalog_review_note = v_new_note
  where id = p_user_id
  returning * into p;

  v_curr := jsonb_build_object(
    'status', p.catalog_status, 'reviewedAt', p.catalog_reviewed_at,
    'reviewedBy', p.catalog_reviewed_by, 'note', p.catalog_review_note
  );

  insert into public.staff_audit_log (actor_id, target_user_id, action, details)
  values (
    v_actor, p_user_id,
    case when p_decision = 'approved' then 'user.catalog_approve' else 'user.catalog_reject' end,
    jsonb_build_object('from', v_prev ->> 'status', 'to', p_decision, 'note', v_note)
  );

  perform public.notify_user(
    p_user_id,
    case when p_decision = 'approved' then 'profile_approved' else 'profile_rejected' end,
    case when v_new_note is not null then jsonb_build_object('note', v_new_note) else '{}'::jsonb end,
    case when p_decision = 'approved' then 'profile_approved:' else 'profile_rejected:' end
      || p_user_id::text || ':' || (extract(epoch from clock_timestamp()))::bigint::text
  );

  return jsonb_build_object('previous', v_prev, 'current', v_curr) || v_who;
end;
$$;

comment on function public.admin_review_profile(uuid, text, text) is
  'Catalog moderation: staff with users.moderate approve or reject a profile (p_decision approved | rejected, optional note kept only on reject, max 1000). Not on yourself. Sets catalog_status/reviewed_at/reviewed_by, writes staff_audit_log (user.catalog_approve / user.catalog_reject) and notifies the person (profile_approved / profile_rejected, payload.note on reject). Repeating the same decision is a no-op. Returns {previous, current, email, full_name, last_name, username, account_type} (contact data for the decision email). Executable by authenticated only.';

revoke all on function public.admin_review_profile(uuid, text, text) from public, anon;
grant execute on function public.admin_review_profile(uuid, text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- B8. staff_catalog_pending_count
-- -----------------------------------------------------------------------------
-- Raises 42501 (like every staff_* function) for callers without users.view.
create or replace function public.staff_catalog_pending_count()
returns bigint
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_count bigint;
begin
  if not public.staff_can(auth.uid(), 'users.view') then
    raise exception 'staff only' using errcode = '42501';
  end if;

  select count(*) into v_count
  from public.profiles p
  where p.catalog_status = 'pending'
    and public.profile_catalog_ready(p.id);
  return v_count;
end;
$$;

comment on function public.staff_catalog_pending_count() is
  'Number of profiles waiting for catalog moderation: catalog_status = pending AND profile_catalog_ready. Needs users.view (raises 42501 otherwise). Executable by authenticated only.';

revoke all on function public.staff_catalog_pending_count() from public, anon;
grant execute on function public.staff_catalog_pending_count() to authenticated;

-- -----------------------------------------------------------------------------
-- A3. Other admin-panel functions: is_admin -> staff_can (bodies = live TEST bodies;
--     same signatures, so CREATE OR REPLACE keeps their grants)
-- -----------------------------------------------------------------------------
create or replace function public.staff_list_leads(
  p_search text default null,
  p_status text default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  email text, created_at timestamptz, user_id uuid, status text, signed_up_at timestamptz,
  total_count bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_pattern text;
begin
  if not public.staff_can(auth.uid(), 'contacts.view') then
    raise exception 'admin only' using errcode = '42501';
  end if;

  v_pattern := case
    when p_search is null or btrim(p_search) = '' then null
    else '%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%'
  end;

  return query
  with lead_rows as (
    select
      l.email::text as lead_email,
      l.created_at as lead_created_at,
      u.id as account_id,
      u.created_at as account_created_at,
      case
        when u.id is null then 'no_account'
        when u.email_confirmed_at is null then 'unconfirmed'
        when coalesce(p.onboarding_step, 0) >= 3 or p.account_type = 'mindsetter' then 'completed'
        else 'confirmed'
      end as lead_status
    from public.leads l
    left join auth.users u on lower(u.email) = lower(l.email)
    left join public.profiles p on p.id = u.id
  )
  select
    r.lead_email,
    r.lead_created_at,
    r.account_id,
    r.lead_status,
    r.account_created_at,
    count(*) over ()
  from lead_rows r
  where (v_pattern is null or r.lead_email ilike v_pattern)
    and (p_status is null or r.lead_status = p_status)
  order by r.lead_created_at desc, r.lead_email
  limit greatest(1, least(coalesce(p_limit, 50), 1000))
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

create or replace function public.staff_list_sessions(
  p_search text default null,
  p_status text default null,
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_has_report boolean default null,
  p_sort text default null,
  p_limit integer default 50,
  p_offset integer default 0,
  p_type text default null
)
returns table (
  id uuid, session_type text, status text, starts_at timestamptz, ends_at timestamptz,
  duration_min integer, topic text, created_at timestamptz, responded_at timestamptz,
  cancelled_at timestamptz, cancel_reason text, reschedule_count integer,
  booker_confirmed_at timestamptz, mindsetter_confirmed_at timestamptz, meet_url text,
  mindsetter_id uuid, mindsetter_name text, mindsetter_username text, mindsetter_email text,
  mindsetter_timezone text, booker_id uuid, booker_name text, booker_username text,
  booker_email text, booker_timezone text, open_reports bigint, has_review boolean,
  review_rating integer, total_count bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_pattern text;
begin
  if auth.uid() is null or not public.staff_can(auth.uid(), 'sessions.view') then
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

create or replace function public.staff_list_session_reports(
  p_search text default null,
  p_status text default null,
  p_reason text default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  id uuid, session_id uuid, reason text, details text, status text, outcome text,
  resolution_note text, resolved_by uuid, resolved_at timestamptz, created_at timestamptz,
  session_status text, session_starts_at timestamptz, session_ends_at timestamptz,
  session_topic text, reporter_id uuid, reporter_name text, reporter_username text,
  reporter_email text, other_id uuid, other_name text, other_username text, other_email text,
  total_count bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_pattern text;
begin
  if auth.uid() is null or not public.staff_can(auth.uid(), 'sessions.view') then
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

create or replace function public.staff_list_session_reviews(
  p_search text default null,
  p_hidden boolean default null,
  p_rating integer default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  id uuid, session_id uuid, rating integer, body text, is_hidden boolean, hidden_reason text,
  hidden_by uuid, hidden_at timestamptz, created_at timestamptz, author_id uuid,
  author_name text, author_username text, author_email text, mindsetter_id uuid,
  mindsetter_name text, mindsetter_username text, mindsetter_email text, total_count bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_pattern text;
begin
  if auth.uid() is null or not public.staff_can(auth.uid(), 'sessions.view') then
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

create or replace function public.admin_cancel_session(p_session uuid, p_reason text)
returns table (
  id uuid, mindsetter_id uuid, booker_id uuid, starts_at timestamptz, ends_at timestamptz,
  duration_min integer, topic text, booker_timezone text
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
  if v_actor is null or not public.staff_can(v_actor, 'sessions.manage') then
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

create or replace function public.admin_resolve_session_reports(
  p_session uuid, p_outcome text, p_note text
)
returns table (
  session_id uuid, mindsetter_id uuid, booker_id uuid, outcome text, reporter_ids uuid[]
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
  if v_actor is null or not public.staff_can(v_actor, 'reports.resolve') then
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

create or replace function public.admin_set_review_hidden(
  p_review uuid, p_hidden boolean, p_reason text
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
  if v_actor is null or not public.staff_can(v_actor, 'reviews.moderate') then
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

-- -----------------------------------------------------------------------------
-- A6. Policies: is_admin / is_staff -> staff_can
-- -----------------------------------------------------------------------------
alter policy "catalog_requests_select_admin" on public.catalog_requests
  using (public.staff_can(auth.uid(), 'requests.manage'));
alter policy "catalog_requests_update_admin" on public.catalog_requests
  using (public.staff_can(auth.uid(), 'requests.manage'))
  with check (public.staff_can(auth.uid(), 'requests.manage'));
alter policy "catalog_requests_delete_admin" on public.catalog_requests
  using (public.staff_can(auth.uid(), 'requests.manage'));

alter policy "homepage_blocks_insert_admin" on public.homepage_blocks
  with check (public.staff_can((select auth.uid()), 'site.edit'));
alter policy "homepage_blocks_update_admin" on public.homepage_blocks
  using (public.staff_can((select auth.uid()), 'site.edit'))
  with check (public.staff_can((select auth.uid()), 'site.edit'));

alter policy "staff_audit_log_select_admin" on public.staff_audit_log
  using (public.staff_can(auth.uid(), 'audit.view'));

alter policy "ambassador_applications_select_staff" on public.ambassador_applications
  using (public.staff_can(auth.uid(), 'requests.manage'));
alter policy "ambassador_applications_update_staff" on public.ambassador_applications
  using (public.staff_can(auth.uid(), 'requests.manage'))
  with check (public.staff_can(auth.uid(), 'requests.manage'));
alter policy "ambassador_applications_delete_staff" on public.ambassador_applications
  using (public.staff_can(auth.uid(), 'requests.manage'));

alter policy "leads_select_staff" on public.leads
  using (public.staff_can(auth.uid(), 'contacts.view'));
alter policy "leads_update_staff" on public.leads
  using (public.staff_can(auth.uid(), 'contacts.view'))
  with check (public.staff_can(auth.uid(), 'contacts.view'));
alter policy "leads_delete_staff" on public.leads
  using (public.staff_can(auth.uid(), 'contacts.view'));

alter policy "newsletter_emails_select_staff" on public.newsletter_emails
  using (public.staff_can(auth.uid(), 'contacts.view'));
alter policy "newsletter_emails_update_staff" on public.newsletter_emails
  using (public.staff_can(auth.uid(), 'contacts.view'))
  with check (public.staff_can(auth.uid(), 'contacts.view'));
alter policy "newsletter_emails_delete_staff" on public.newsletter_emails
  using (public.staff_can(auth.uid(), 'contacts.view'));

alter policy "homepage_waitlist_select_staff" on public.homepage_waitlist
  using (public.staff_can(auth.uid(), 'contacts.view'));
alter policy "homepage_waitlist_delete_staff" on public.homepage_waitlist
  using (public.staff_can(auth.uid(), 'contacts.view'));

-- Storage: admin access to profile media (same object-name shapes as 20261114170000) -> users.manage
drop policy if exists "admin_profile_media_select" on storage.objects;
create policy "admin_profile_media_select"
  on storage.objects for select to authenticated
  using (
    public.staff_can((select auth.uid()), 'users.manage')
    and (
      (bucket_id = 'avatars' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/avatar\.(jpg|png)$')
      or (bucket_id = 'avatar-originals' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/original$')
      or (bucket_id in ('covers', 'reel-life') and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[^/]+$')
    )
  );

drop policy if exists "admin_profile_media_insert" on storage.objects;
create policy "admin_profile_media_insert"
  on storage.objects for insert to authenticated
  with check (
    public.staff_can((select auth.uid()), 'users.manage')
    and (
      (bucket_id = 'avatars' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/avatar\.(jpg|png)$')
      or (bucket_id = 'avatar-originals' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/original$')
      or (bucket_id = 'covers' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/promo-thumb-[0-9]+-[a-z0-9]+\.(png|jpg|webp)$')
      or (bucket_id = 'reel-life' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/reel-[0-9]+-[a-z0-9]+\.(jpg|png)$')
    )
  );

drop policy if exists "admin_profile_media_update" on storage.objects;
create policy "admin_profile_media_update"
  on storage.objects for update to authenticated
  using (
    public.staff_can((select auth.uid()), 'users.manage')
    and (
      (bucket_id = 'avatars' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/avatar\.(jpg|png)$')
      or (bucket_id = 'avatar-originals' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/original$')
      or (bucket_id = 'covers' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/promo-thumb-[0-9]+-[a-z0-9]+\.(png|jpg|webp)$')
      or (bucket_id = 'reel-life' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/reel-[0-9]+-[a-z0-9]+\.(jpg|png)$')
    )
  )
  with check (
    public.staff_can((select auth.uid()), 'users.manage')
    and (
      (bucket_id = 'avatars' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/avatar\.(jpg|png)$')
      or (bucket_id = 'avatar-originals' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/original$')
      or (bucket_id = 'covers' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/promo-thumb-[0-9]+-[a-z0-9]+\.(png|jpg|webp)$')
      or (bucket_id = 'reel-life' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/reel-[0-9]+-[a-z0-9]+\.(jpg|png)$')
    )
  );

drop policy if exists "admin_profile_media_delete" on storage.objects;
create policy "admin_profile_media_delete"
  on storage.objects for delete to authenticated
  using (
    public.staff_can((select auth.uid()), 'users.manage')
    and (bucket_id in ('covers', 'reel-life') and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[^/]+$')
  );

-- -----------------------------------------------------------------------------
-- C1. catalog_pins
-- -----------------------------------------------------------------------------
create table if not exists public.catalog_pins (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  kind       text not null check (kind in ('mindsetter', 'member')),
  "position" int not null check ("position" >= 0),
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

comment on table public.catalog_pins is
  'Admin-chosen order of the people previewed on the /explore "All" tab, per kind (mindsetter | member), position 0..n-1. Pinned people come first in catalog_people(p_pinned_first => true); a pin of someone not in the catalog is ignored there. Staff with admin.access read; written only by admin_set_catalog_pins() (security definer, site.edit). No client write policies.';

create index if not exists catalog_pins_kind_position_idx on public.catalog_pins (kind, "position");

drop trigger if exists set_catalog_pins_updated_at on public.catalog_pins;
create trigger set_catalog_pins_updated_at
  before update on public.catalog_pins
  for each row execute function public.set_updated_at();

alter table public.catalog_pins enable row level security;

drop policy if exists "catalog_pins_select_staff" on public.catalog_pins;
create policy "catalog_pins_select_staff" on public.catalog_pins
  for select to authenticated
  using (public.staff_can((select auth.uid()), 'admin.access'));

revoke all on table public.catalog_pins from public, anon, authenticated;
grant select on table public.catalog_pins to authenticated;

-- -----------------------------------------------------------------------------
-- C2. admin_set_catalog_pins
-- -----------------------------------------------------------------------------
create or replace function public.admin_set_catalog_pins(p_kind text, p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_ids   uuid[];
  v_bad   int;
begin
  if v_actor is null or not public.staff_can(v_actor, 'site.edit') then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('mindsetter', 'member') then
    raise exception 'invalid kind' using errcode = '22023';
  end if;

  -- Duplicates removed, first occurrence wins, array order kept.
  select coalesce(array_agg(t.id order by t.first_ord), '{}')
    into v_ids
    from (
      select u.id, min(u.ord) as first_ord
      from unnest(coalesce(p_ids, '{}'::uuid[])) with ordinality as u(id, ord)
      where u.id is not null
      group by u.id
    ) t;

  if cardinality(v_ids) > 24 then
    raise exception 'at most 24 pinned people' using errcode = '22023';
  end if;

  select count(*) into v_bad
  from unnest(v_ids) as x(id)
  where not exists (
    select 1 from public.profiles p where p.id = x.id and p.account_type = p_kind
  );
  if v_bad > 0 then
    raise exception 'every id must be an existing % profile', p_kind using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('catalog_pins:' || p_kind));

  delete from public.catalog_pins where kind = p_kind;
  insert into public.catalog_pins (profile_id, kind, "position")
  select x.id, p_kind, (x.ord - 1)::int
  from unnest(v_ids) with ordinality as x(id, ord);

  insert into public.staff_audit_log (actor_id, target_ref, action, details)
  values (
    v_actor, p_kind, 'catalog.pins',
    jsonb_build_object('kind', p_kind, 'ids', to_jsonb(v_ids))
  );
end;
$$;

comment on function public.admin_set_catalog_pins(text, uuid[]) is
  'Replaces the pinned order of one kind (mindsetter | member) for the /explore "All" tab in one transaction. Needs site.edit. At most 24 ids (after removing duplicates, first kept); every id must be a profile whose account_type matches the kind. Audit row catalog.pins. Executable by authenticated only.';

revoke all on function public.admin_set_catalog_pins(text, uuid[]) from public, anon;
grant execute on function public.admin_set_catalog_pins(text, uuid[]) to authenticated;

-- -----------------------------------------------------------------------------
-- C3. staff_list_catalog_pins
-- -----------------------------------------------------------------------------
create or replace function public.staff_list_catalog_pins(p_kind text)
returns table (
  id uuid, username text, full_name text, last_name text, avatar_url text,
  "position" int, in_catalog boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if not public.staff_can(auth.uid(), 'admin.access') then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('mindsetter', 'member') then
    raise exception 'invalid kind' using errcode = '22023';
  end if;

  return query
  select
    p.id,
    p.username::text,
    p.full_name::text,
    p.last_name::text,
    p.avatar_url::text,
    cp."position",
    exists (select 1 from public.catalog_visible_people(p_kind) v where v.id = p.id)
  from public.catalog_pins cp
  join public.profiles p on p.id = cp.profile_id
  where cp.kind = p_kind
  order by cp."position";
end;
$$;

comment on function public.staff_list_catalog_pins(text) is
  'The pinned people of one kind in order, with in_catalog = whether the person currently appears in the catalog. Needs admin.access. Executable by authenticated only.';

revoke all on function public.staff_list_catalog_pins(text) from public, anon;
grant execute on function public.staff_list_catalog_pins(text) to authenticated;

-- -----------------------------------------------------------------------------
-- C4. catalog_people(..., p_pinned_first)
-- -----------------------------------------------------------------------------
drop function if exists public.catalog_people(text, text, text[], text[], text[], text[], integer, integer);

create or replace function public.catalog_people(
  p_kind text,
  p_search text default null,
  p_industries text[] default null,
  p_interests text[] default null,
  p_countries text[] default null,
  p_languages text[] default null,
  p_limit integer default 24,
  p_offset integer default 0,
  p_pinned_first boolean default false
)
returns table (
  id uuid, username text, full_name text, last_name text, avatar_url text, role text,
  company text, city text, region_name text, country text, country_code text,
  industries text[], industry_custom text, languages text[], topics text[],
  is_verified boolean, total_count bigint
)
language sql
stable
security definer
set search_path = public
as $$
  with q as (
    select
      nullif(
        btrim(
          regexp_replace(
            left(btrim(coalesce(p_search, '')), 100),
            '^@', ''
          )
        ),
        ''
      ) as s
  ),
  pat as (
    select
      case
        when q.s is null then null
        else '%' || replace(replace(replace(q.s, '\', '\\'), '%', '\%'), '_', '\_') || '%'
      end as pattern
    from q
  ),
  f as (
    select
      nullif((select array_agg(x) from unnest(p_industries[1:50]) x), '{}') as industries,
      nullif((select array_agg(x) from unnest(p_interests[1:50]) x), '{}') as interests,
      nullif((select array_agg(x) from unnest(p_languages[1:50]) x), '{}') as languages,
      nullif(
        (select array_agg(upper(btrim(x))) from unnest(p_countries[1:50]) x),
        '{}'
      ) as countries
  )
  select
    v.id, v.username, v.full_name, v.last_name, v.avatar_url, v.role, v.company,
    v.city, v.region_name, v.country, v.country_code,
    v.industries, v.industry_custom, v.languages, v.topics, v.is_verified,
    count(*) over () as total_count
  from public.catalog_visible_people(p_kind) v
  left join public.catalog_pins cp
    on coalesce(p_pinned_first, false) and cp.profile_id = v.id and cp.kind = p_kind
  cross join pat
  cross join f
  where
    (
      pat.pattern is null
      or (v.full_name || ' ' || coalesce(v.last_name, '')) ilike pat.pattern
      or v.username ilike pat.pattern
      or coalesce(v.role, '') ilike pat.pattern
      or coalesce(v.company, '') ilike pat.pattern
      or exists (select 1 from unnest(v.topics) t where t ilike pat.pattern)
    )
    and (f.industries is null or v.industries && f.industries)
    and (f.interests is null or v.interests && f.interests)
    and (f.languages is null or v.languages && f.languages)
    and (f.countries is null or upper(v.country_code) = any (f.countries))
  order by
    cp."position" asc nulls last,
    v.is_verified desc,
    (cardinality(v.topics) > 0) desc,
    v.created_at desc nulls last,
    v.id
  limit greatest(1, least(coalesce(p_limit, 24), 48))
  offset greatest(0, least(coalesce(p_offset, 0), 5000));
$$;

comment on function public.catalog_people(text, text, text[], text[], text[], text[], integer, integer, boolean) is
  'Public catalog search (anon + authenticated) over catalog_visible_people: approved people only. p_pinned_first = true puts the admin-pinned people of that kind first by catalog_pins.position, then the normal order (verified, with topics, newest). Count is a window total.';

revoke all on function public.catalog_people(text, text, text[], text[], text[], text[], integer, integer, boolean) from public;
grant execute on function public.catalog_people(text, text, text[], text[], text[], text[], integer, integer, boolean) to anon, authenticated, service_role;
