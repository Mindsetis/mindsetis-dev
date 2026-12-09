-- =============================================================================
-- Staff permissions hardening (follow-up to 20261209100000, 09.12.2026).
--
-- The team roles (admin / manager / moderator) landed, but many policies and guard triggers
-- still asked is_staff(auth.uid()), which is true for a moderator too. This migration moves
-- every WRITE (and the sensitive reads) to the permission matrix of staff_can(uid, perm):
--
--   1. profiles / mindsetter_profiles direct writes need users.manage (moderators: no direct
--      writes). The guard triggers check permissions instead of is_staff().
--   2. page_hidden / industry_custom_status / mindsetter_profiles.is_public change only via
--      users.manage (admin, manager - as before) or the two new moderator RPCs
--      admin_set_page_published / admin_set_industry_custom_status, which set a
--      transaction-local marker (GUC mindsetis.staff_rpc = '<purpose>:<target uuid>', same
--      idea as the cron GUC mindsetis.bypass_reason) after checking users.moderate, not-self
--      and the team-role rule. The marker is reset right after the UPDATE.
--   3. profiles.catalog_status changes only through admin_review_profile (marker
--      'catalog:<uuid>') or service_role / a direct DB connection without JWT (auth.role() is
--      null: migrations, cron). Any other write silently keeps OLD (INSERT: forced 'pending').
--   4. Review details moved out of profiles (readable by every authenticated user) into
--      profile_catalog_reviews (staff users.view only). The columns catalog_reviewed_at /
--      catalog_reviewed_by / catalog_review_note are DROPPED from profiles (data migrated).
--      admin_review_profile keeps its return shape; it now also needs team.manage when the
--      target has a team role.
--   5. my_catalog_review(): the person's own status / note (rejected only) / ready flag.
--   6. profiles_read hides catalog_status = 'rejected' rows from other authenticated users.
--   7. Sweep of all is_staff / is_admin users (table below).
--   8. profile_catalog_ready(uuid): explicit grant to service_role.
--   9. staff_role_of / staff_can / is_staff / is_admin answer anon + authenticated callers only
--      for uid = auth.uid() (grep of every function body, policy, view, cron job and the TS
--      code: none is ever called with another uid, and no TS code calls them through rpc()).
--      The new RPCs below read staff_roles directly for a TARGET user, not through these.
--
-- SWEEP (live pg_policies + pg_proc on TEST, 09.12.2026)
--   object                                        old            new / kept
--   --------------------------------------------  -------------  ---------------------------
--   POLICY profiles_update_staff                  is_staff       users.manage
--   POLICY mindsetter_profiles_update_staff       is_staff       users.manage
--   POLICY events_update_staff                    is_staff       users.manage
--   POLICY email_messages_read_staff              is_staff       audit.view
--   POLICY email_events_read_staff                is_staff       audit.view
--   POLICY session_meeting_links_select_own_or_staff  is_staff (staff branch)  sessions.manage
--   POLICY geo_countries/admin1/cities_write_staff  is_staff     is_admin (reference data)
--   POLICY profiles_read                          is_staff       KEPT (read = users.view, all 3
--                                                                roles) + rejected rows hidden
--   POLICY mindsetter_profiles_read               is_staff       KEPT (read, users.view)
--   POLICY events_read / event_participants_read  is_staff       KEPT (read, admin.access)
--   POLICY session_reports_select_reporter_or_staff  is_staff    KEPT (read, reports.resolve)
--   POLICY session_reviews_select_author_mindsetter_staff  is_staff  KEPT (read, reviews.moderate)
--   POLICY session_settings_read_public           is_staff       KEPT (read, sessions.view)
--   POLICY session_time_proposals_select_participant_or_staff  is_staff  KEPT (read, sessions.view)
--   POLICY sessions_read_own                      is_staff       KEPT (read, sessions.view)
--   POLICY staff_roles_read_own_or_staff          is_staff       KEPT (read; every team role
--                                                                already sees roles in the user list)
--   FN guard_profiles_protected_columns           is_staff       users.manage (+ cron GUC kept)
--   FN guard_profiles_photo_requirement_waived    is_staff       users.manage
--   FN guard_profiles_industry_custom_status      is_staff       users.manage or RPC marker
--   FN guard_profiles_page_hidden                 is_staff       users.manage or RPC marker;
--                                                                catalog_status: marker / service
--   FN guard_mindsetter_profiles_is_public        is_staff       users.manage or RPC marker
--   FN guard_events_status                        is_staff       users.manage
--   FN audit_staff_profile_edit                   is_staff       KEPT (audit only: logs when the
--                                                                actor is staff, writes nothing
--                                                                else); skip list drops the 3
--                                                                dropped columns
--   FN audit_staff_change                         is_staff       KEPT (audit only, as above)
--   FN audit_catalog_request_change               is_staff       KEPT (audit only; the write
--                                                                itself needs requests.manage)
--   FN admin_*/staff_list_*/staff_catalog_*/...   staff_can      already permission based (the
--                                                                previous migration)
--
-- Known remaining gap (not changed here, needs a product decision): a manager with
-- users.manage can still edit / block / un-verify an admin's PROFILE row through
-- profiles_update_staff. The RPCs added here do refuse team members without team.manage.
--
-- Idempotent: safe to re-run via `npm run db:push`.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 4a. profile_catalog_reviews (review details, staff-only)
-- -----------------------------------------------------------------------------
create table if not exists public.profile_catalog_reviews (
  profile_id  uuid primary key references public.profiles(id) on delete cascade,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  note        text check (char_length(note) <= 1000),
  created_at  timestamptz default now(),
  updated_at  timestamptz default now()
);

comment on table public.profile_catalog_reviews is
  'Details of the last catalog moderation decision per profile (who, when, rejection note, max 1000 chars). Kept out of profiles because profiles rows are readable by every authenticated user. Read: staff with users.view. Written only by admin_review_profile() (security definer) / service role - no client write policies. The person sees their own note through my_catalog_review().';

drop trigger if exists set_profile_catalog_reviews_updated_at on public.profile_catalog_reviews;
create trigger set_profile_catalog_reviews_updated_at
  before update on public.profile_catalog_reviews
  for each row execute function public.set_updated_at();

alter table public.profile_catalog_reviews enable row level security;

drop policy if exists "profile_catalog_reviews_select_staff" on public.profile_catalog_reviews;
create policy "profile_catalog_reviews_select_staff" on public.profile_catalog_reviews
  for select to authenticated
  using (public.staff_can((select auth.uid()), 'users.view'));

revoke all on table public.profile_catalog_reviews from public, anon, authenticated;
grant select on table public.profile_catalog_reviews to authenticated;
grant all on table public.profile_catalog_reviews to service_role;

-- 4b. Move the existing data (only while the old columns still exist).
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles' and column_name = 'catalog_reviewed_at'
  ) then
    insert into public.profile_catalog_reviews (profile_id, reviewed_by, reviewed_at, note)
    select p.id, rb.id, p.catalog_reviewed_at, p.catalog_review_note
    from public.profiles p
    left join public.profiles rb on rb.id = p.catalog_reviewed_by
    where p.catalog_reviewed_at is not null
       or p.catalog_reviewed_by is not null
       or p.catalog_review_note is not null
    on conflict (profile_id) do nothing;
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- 9. staff_role_of / staff_can / is_staff / is_admin: real answers only for auth.uid()
--    (anon / authenticated JWT callers); service_role, postgres, cron, auth admin: any uid.
-- -----------------------------------------------------------------------------
create or replace function public.staff_role_of(uid uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select sr.role::text
  from public.staff_roles sr
  where sr.user_id = uid
    and (uid is not distinct from auth.uid() or coalesce(auth.role(), '') not in ('anon', 'authenticated'))
  limit 1;
$$;

comment on function public.staff_role_of(uuid) is
  'The team role of uid (admin | manager | moderator) or null for a non-staff user / null uid. For anon/authenticated callers only uid = auth.uid() gets a real answer (no lookup of other people); service role and direct DB connections may ask about any uid. security definer + pinned search_path, safe inside RLS policies.';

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
        and (uid is not distinct from auth.uid() or coalesce(auth.role(), '') not in ('anon', 'authenticated'))
      limit 1
    ),
    false
  );
$$;

comment on function public.staff_can(uuid, text) is
  'Permission matrix of the team roles. team.manage = admin; admin.access/users.view/users.moderate/sessions.view/reports.resolve/reviews.moderate = admin, manager, moderator; users.manage/users.export/sessions.manage/requests.manage/contacts.view/site.edit/audit.view = admin, manager. Unknown permission, null uid or non-staff = false. For anon/authenticated callers only uid = auth.uid() gets a real answer; service role and direct DB connections may ask about any uid. security definer + pinned search_path, safe inside RLS policies.';

create or replace function public.is_staff(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.staff_roles sr
    where sr.user_id = uid
      and (uid is not distinct from auth.uid() or coalesce(auth.role(), '') not in ('anon', 'authenticated'))
  );
$$;

create or replace function public.is_admin(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.staff_roles sr
    where sr.user_id = uid
      and sr.role = 'admin'
      and (uid is not distinct from auth.uid() or coalesce(auth.role(), '') not in ('anon', 'authenticated'))
  );
$$;

-- -----------------------------------------------------------------------------
-- 1 + 2 + 3. Guard triggers
-- -----------------------------------------------------------------------------
create or replace function public.guard_profiles_protected_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.staff_can(auth.uid(), 'users.manage')
     or auth.role() = 'service_role'
  then
    return new;
  end if;

  -- Narrow, structurally-scoped cron bypass: only an UPDATE that leaves
  -- verification_status/account_type/is_blocked unchanged (i.e. it can only
  -- ever be touching access_restricted) may pass via the GUC. `tg_op =
  -- 'UPDATE'` is checked first so `old.*` is never referenced on INSERT
  -- (where OLD is not assigned).
  if current_setting('mindsetis.bypass_reason', true) = 'expire_unverified_access'
     and tg_op = 'UPDATE'
     and new.verification_status = old.verification_status
     and new.account_type = old.account_type
     and new.is_blocked = old.is_blocked
  then
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- Never trust client input for these on self-insert: coerce to safe
    -- defaults rather than rejecting the insert outright.
    new.verification_status := 'unverified';
    new.account_type := 'member';
    new.is_blocked := false;
    new.access_restricted := false;
    return new;
  end if;

  if new.verification_status is distinct from old.verification_status then
    raise exception 'Only staff may change profiles.verification_status';
  end if;

  if new.account_type is distinct from old.account_type then
    raise exception 'Only staff may change profiles.account_type';
  end if;

  if new.is_blocked is distinct from old.is_blocked then
    raise exception 'Only staff may change profiles.is_blocked';
  end if;

  if new.access_restricted is distinct from old.access_restricted then
    raise exception 'Only staff may change profiles.access_restricted';
  end if;

  return new;
end;
$$;

create or replace function public.guard_profiles_photo_requirement_waived()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.staff_can(auth.uid(), 'users.manage') or auth.role() = 'service_role' then
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- Never trust client input for this on self-insert: coerce to the safe
    -- default rather than rejecting the insert outright.
    new.photo_requirement_waived := false;
    return new;
  end if;

  -- UPDATE
  if new.photo_requirement_waived is distinct from old.photo_requirement_waived then
    raise exception 'Only staff may change profiles.photo_requirement_waived';
  end if;

  return new;
end;
$$;

create or replace function public.guard_profiles_industry_custom_status()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.staff_can(auth.uid(), 'users.manage') or auth.role() = 'service_role' then
    return new;
  end if;

  -- admin_set_industry_custom_status() (users.moderate, not self) marks its own UPDATE.
  if tg_op = 'UPDATE'
     and current_setting('mindsetis.staff_rpc', true) = 'industry:' || new.id::text
  then
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- Never trust client input for this on self-insert (profiles_insert_own
    -- lets a user insert their own row): coerce to the safe default rather
    -- than rejecting the insert outright.
    new.industry_custom_status := 'pending';
    return new;
  end if;

  -- UPDATE
  if new.industry_custom_status is distinct from old.industry_custom_status then
    raise exception 'Only staff may change profiles.industry_custom_status';
  end if;

  if new.industry_custom is distinct from old.industry_custom then
    -- A non-staff caller changed the free-text value itself: whatever the
    -- status was, it no longer applies to the new text. Reset instead of
    -- rejecting, so the normal "edit my profile" flow keeps working.
    new.industry_custom_status := 'pending';
  end if;

  return new;
end;
$$;

-- page_hidden (users.manage or the page RPC marker) + catalog_status (RPC marker / service role /
-- direct connection only). The three review-detail columns no longer exist on profiles.
create or replace function public.guard_profiles_page_hidden()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_marker   text := coalesce(current_setting('mindsetis.staff_rpc', true), '');
  v_internal boolean := auth.role() is null or auth.role() = 'service_role';
begin
  -- catalog_status: only admin_review_profile (marker), the service role, or a direct DB
  -- connection without a JWT (migrations / cron). Everyone else, staff included, keeps OLD.
  if not (v_internal or v_marker = 'catalog:' || new.id::text) then
    if tg_op = 'INSERT' then
      new.catalog_status := 'pending';
    else
      new.catalog_status := old.catalog_status;
    end if;
  end if;

  if auth.role() = 'service_role'
     or public.staff_can(auth.uid(), 'users.manage')
     or (tg_op = 'UPDATE' and v_marker = 'page:' || new.id::text)
  then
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
  'BEFORE INSERT/UPDATE guard on profiles. page_hidden: changed only by users.manage, the service role, or admin_set_page_published() (transaction-local marker mindsetis.staff_rpc = page:<uuid>); forced to false on INSERT / rejected on UPDATE for everyone else. catalog_status: changed only by admin_review_profile() (marker catalog:<uuid>), the service role, or a direct DB connection without a JWT; any other write silently keeps OLD (INSERT: pending), staff with users.manage included.';

create or replace function public.guard_mindsetter_profiles_is_public()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.staff_can(auth.uid(), 'users.manage')
     or auth.role() = 'service_role'
     or (tg_op = 'UPDATE' and current_setting('mindsetis.staff_rpc', true) = 'page:' || new.id::text)
  then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.is_public then
      raise exception 'Only staff may set mindsetter_profiles.is_public = true';
    end if;
    return new;
  end if;

  -- UPDATE: only guard actual changes to is_public. A non-staff owner editing
  -- any other column of an already-published (is_public = true) row must not
  -- be blocked — new.is_public carrying over unchanged is not an attempt to
  -- change it.
  if new.is_public is distinct from old.is_public then
    raise exception 'Only staff may set mindsetter_profiles.is_public = true';
  end if;

  return new;
end;
$$;

create or replace function public.guard_events_status()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.staff_can(auth.uid(), 'users.manage') or auth.role() = 'service_role' then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.status := 'draft';
    return new;
  end if;

  if new.status is distinct from old.status then
    raise exception 'Only staff may change events.status';
  end if;

  return new;
end;
$$;

revoke all on function public.guard_profiles_protected_columns() from public, anon, authenticated;
revoke all on function public.guard_profiles_photo_requirement_waived() from public, anon, authenticated;
revoke all on function public.guard_profiles_industry_custom_status() from public, anon, authenticated;
revoke all on function public.guard_profiles_page_hidden() from public, anon, authenticated;
revoke all on function public.guard_mindsetter_profiles_is_public() from public, anon, authenticated;
revoke all on function public.guard_events_status() from public, anon, authenticated;

-- The generic content log: same body as before, skip list without the dropped columns.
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
      'catalog_status'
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
-- 2. Moderator RPCs
-- -----------------------------------------------------------------------------
-- Audit rows come from the existing AFTER UPDATE trigger audit_staff_change (user.publish /
-- user.unpublish / user.industry_approve / user.industry_reject, actor = auth.uid()); these
-- functions deliberately write none of their own.
create or replace function public.admin_set_page_published(p_user_id uuid, p_published boolean)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_type  text;
  v_role  text;
  v_cur   boolean;
begin
  if v_actor is null or not public.staff_can(v_actor, 'users.moderate') then
    raise exception 'staff only' using errcode = '42501';
  end if;
  if p_published is null then
    raise exception 'p_published is required' using errcode = '22023';
  end if;
  if p_user_id is null then
    raise exception 'user not found' using errcode = 'P0002';
  end if;
  if p_user_id = v_actor then
    raise exception 'cannot change the page of your own profile' using errcode = '42501';
  end if;

  select p.account_type into v_type from public.profiles p where p.id = p_user_id;
  if not found then
    raise exception 'user not found' using errcode = 'P0002';
  end if;

  -- Team members are only touched by someone with team.manage (read directly: the helper
  -- functions answer only for the caller's own uid).
  select sr.role into v_role from public.staff_roles sr where sr.user_id = p_user_id;
  if v_role is not null and not public.staff_can(v_actor, 'team.manage') then
    raise exception 'team members can only be changed by an admin' using errcode = '42501';
  end if;

  if v_type = 'mindsetter' then
    select mp.is_public into v_cur
    from public.mindsetter_profiles mp where mp.id = p_user_id for update;
    if not found then
      raise exception 'mindsetter profile not found' using errcode = 'P0002';
    end if;
    if v_cur is not distinct from p_published then
      return 'unchanged';
    end if;
    perform set_config('mindsetis.staff_rpc', 'page:' || p_user_id::text, true);
    update public.mindsetter_profiles set is_public = p_published where id = p_user_id;
    perform set_config('mindsetis.staff_rpc', '', true);
  else
    select p.page_hidden into v_cur from public.profiles p where p.id = p_user_id for update;
    if (not v_cur) = p_published then
      return 'unchanged';
    end if;
    perform set_config('mindsetis.staff_rpc', 'page:' || p_user_id::text, true);
    update public.profiles set page_hidden = not p_published where id = p_user_id;
    perform set_config('mindsetis.staff_rpc', '', true);
  end if;

  return 'changed';
end;
$$;

comment on function public.admin_set_page_published(uuid, boolean) is
  'Moderation: publish / unpublish a person''s page. Mindsetter -> mindsetter_profiles.is_public (P0002 when there is no Mindsetter row), Member -> profiles.page_hidden = not p_published. Needs users.moderate; refuses yourself (42501) and, without team.manage, team members (42501); P0002 for an unknown user. The audit row (user.publish / user.unpublish) is written by the existing audit trigger. Returns changed | unchanged. Executable by authenticated only.';

revoke all on function public.admin_set_page_published(uuid, boolean) from public, anon;
grant execute on function public.admin_set_page_published(uuid, boolean) to authenticated;

create or replace function public.admin_set_industry_custom_status(p_user_id uuid, p_status text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor  uuid := auth.uid();
  v_role   text;
  v_custom text;
  v_cur    text;
begin
  if v_actor is null or not public.staff_can(v_actor, 'users.moderate') then
    raise exception 'staff only' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('pending', 'approved', 'rejected') then
    raise exception 'invalid status' using errcode = '22023';
  end if;
  if p_user_id is null then
    raise exception 'user not found' using errcode = 'P0002';
  end if;
  if p_user_id = v_actor then
    raise exception 'cannot change the industry status of your own profile' using errcode = '42501';
  end if;

  select p.industry_custom, p.industry_custom_status into v_custom, v_cur
  from public.profiles p where p.id = p_user_id for update;
  if not found then
    raise exception 'user not found' using errcode = 'P0002';
  end if;

  select sr.role into v_role from public.staff_roles sr where sr.user_id = p_user_id;
  if v_role is not null and not public.staff_can(v_actor, 'team.manage') then
    raise exception 'team members can only be changed by an admin' using errcode = '42501';
  end if;

  if v_custom is null then
    raise exception 'the person has no custom industry' using errcode = '22023';
  end if;
  if v_cur is not distinct from p_status then
    return 'unchanged';
  end if;

  perform set_config('mindsetis.staff_rpc', 'industry:' || p_user_id::text, true);
  update public.profiles set industry_custom_status = p_status where id = p_user_id;
  perform set_config('mindsetis.staff_rpc', '', true);

  return 'changed';
end;
$$;

comment on function public.admin_set_industry_custom_status(uuid, text) is
  'Moderation: approve / reject / reset (p_status approved | rejected | pending) a person''s free-text industry. Only when industry_custom is not null (22023 otherwise). Needs users.moderate; refuses yourself (42501) and, without team.manage, team members (42501); P0002 for an unknown user. The audit row (user.industry_approve / user.industry_reject) is written by the existing audit trigger. Returns changed | unchanged. Executable by authenticated only.';

revoke all on function public.admin_set_industry_custom_status(uuid, text) from public, anon;
grant execute on function public.admin_set_industry_custom_status(uuid, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 4c. admin_review_profile: review details in profile_catalog_reviews, team-role rule
-- -----------------------------------------------------------------------------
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
  v_role  text;
  v_old_at   timestamptz;
  v_old_by   uuid;
  v_old_note text;
  v_new_at   timestamptz;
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

  -- Team members are only reviewed by someone with team.manage (read directly: the helper
  -- functions answer only for the caller's own uid).
  select sr.role into v_role from public.staff_roles sr where sr.user_id = p_user_id;
  if v_role is not null and not public.staff_can(v_actor, 'team.manage') then
    raise exception 'team members can only be reviewed by an admin' using errcode = '42501';
  end if;

  select u.email::text into v_email from auth.users u where u.id = p_user_id;

  select r.reviewed_at, r.reviewed_by, r.note into v_old_at, v_old_by, v_old_note
  from public.profile_catalog_reviews r where r.profile_id = p_user_id;

  v_who := jsonb_build_object(
    'email', v_email, 'full_name', p.full_name, 'last_name', p.last_name,
    'username', p.username, 'account_type', p.account_type
  );
  v_new_note := case when p_decision = 'rejected' then v_note else null end;

  v_prev := jsonb_build_object(
    'status', p.catalog_status, 'reviewedAt', v_old_at,
    'reviewedBy', v_old_by, 'note', v_old_note
  );

  -- Same decision and note again (double click): nothing to change, log or send.
  if p.catalog_status = p_decision and v_old_note is not distinct from v_new_note then
    return jsonb_build_object('previous', v_prev, 'current', v_prev) || v_who;
  end if;

  v_new_at := now();

  perform set_config('mindsetis.staff_rpc', 'catalog:' || p_user_id::text, true);
  update public.profiles
  set catalog_status = p_decision
  where id = p_user_id
  returning * into p;
  perform set_config('mindsetis.staff_rpc', '', true);

  insert into public.profile_catalog_reviews (profile_id, reviewed_by, reviewed_at, note)
  values (p_user_id, v_actor, v_new_at, v_new_note)
  on conflict (profile_id) do update
    set reviewed_by = excluded.reviewed_by,
        reviewed_at = excluded.reviewed_at,
        note = excluded.note;

  v_curr := jsonb_build_object(
    'status', p.catalog_status, 'reviewedAt', v_new_at,
    'reviewedBy', v_actor, 'note', v_new_note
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
  'Catalog moderation: staff with users.moderate approve or reject a profile (p_decision approved | rejected, optional note kept only on reject, max 1000). Not on yourself; team members only with team.manage. Sets profiles.catalog_status (guard marker) and upserts profile_catalog_reviews (reviewed_at/by, note), writes staff_audit_log (user.catalog_approve / user.catalog_reject) and notifies the person (profile_approved / profile_rejected, payload.note on reject). Repeating the same decision is a no-op. Returns {previous, current, email, full_name, last_name, username, account_type}, previous/current = {status, reviewedAt, reviewedBy, note}. Executable by authenticated only.';

revoke all on function public.admin_review_profile(uuid, text, text) from public, anon;
grant execute on function public.admin_review_profile(uuid, text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 4d. Drop the review columns from profiles (every function above no longer touches them)
-- -----------------------------------------------------------------------------
alter table public.profiles drop column if exists catalog_reviewed_at;
alter table public.profiles drop column if exists catalog_reviewed_by;
alter table public.profiles drop column if exists catalog_review_note;

comment on column public.profiles.catalog_status is
  'Moderation before the catalog: pending (new, not in /explore) | approved | rejected (public page hidden from everyone but the owner and staff). Separate from verification_status. Changed only by admin_review_profile() / service role (guard_profiles_page_hidden). Who / when / the rejection note live in profile_catalog_reviews.';

-- -----------------------------------------------------------------------------
-- 5. my_catalog_review: the person's own moderation state
-- -----------------------------------------------------------------------------
create or replace function public.my_catalog_review()
returns table (status text, note text, ready boolean)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.catalog_status::text,
    case when p.catalog_status = 'rejected' then r.note else null end,
    public.profile_catalog_ready(p.id)
  from public.profiles p
  left join public.profile_catalog_reviews r on r.profile_id = p.id
  where p.id = auth.uid();
$$;

comment on function public.my_catalog_review() is
  'The caller''s own catalog moderation state: status (pending | approved | rejected), note (the rejection reason, only while rejected) and ready (profile_catalog_ready: the profile meets every catalog condition except the moderation decision). One row for a signed-in user, none for anon. Executable by authenticated only.';

revoke all on function public.my_catalog_review() from public, anon;
grant execute on function public.my_catalog_review() to authenticated;

-- -----------------------------------------------------------------------------
-- 8. profile_catalog_ready: explicit service_role grant (still internal otherwise)
-- -----------------------------------------------------------------------------
grant execute on function public.profile_catalog_ready(uuid) to service_role;

-- -----------------------------------------------------------------------------
-- 1 + 6 + 7. Policies
-- -----------------------------------------------------------------------------
alter policy "profiles_update_staff" on public.profiles
  using (public.staff_can(auth.uid(), 'users.manage'))
  with check (public.staff_can(auth.uid(), 'users.manage'));

alter policy "mindsetter_profiles_update_staff" on public.mindsetter_profiles
  using (public.staff_can(auth.uid(), 'users.manage'))
  with check (public.staff_can(auth.uid(), 'users.manage'));

alter policy "profiles_read" on public.profiles
  using (
    ((is_blocked = false) and (catalog_status <> 'rejected') and (auth.uid() is not null))
    or (auth.uid() = id)
    or public.is_staff(auth.uid())
    or public.is_public_mindsetter(id)
  );

alter policy "events_update_staff" on public.events
  using (public.staff_can(auth.uid(), 'users.manage'))
  with check (public.staff_can(auth.uid(), 'users.manage'));

alter policy "email_messages_read_staff" on public.email_messages
  using (public.staff_can(auth.uid(), 'audit.view'));
alter policy "email_events_read_staff" on public.email_events
  using (public.staff_can(auth.uid(), 'audit.view'));

alter policy "session_meeting_links_select_own_or_staff" on public.session_meeting_links
  using ((auth.uid() = mindsetter_id) or public.staff_can(auth.uid(), 'sessions.manage'));

alter policy "geo_countries_write_staff" on public.geo_countries
  using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));
alter policy "geo_admin1_write_staff" on public.geo_admin1
  using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));
alter policy "geo_cities_write_staff" on public.geo_cities
  using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));
