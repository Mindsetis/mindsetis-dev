-- =============================================================================
-- Team members' profiles are written only by an Admin (09.12.2026, follow-up to
-- 20261209110000).
--
-- users.manage (admin + manager) could still edit, block or un-verify the profile of an
-- admin / manager / moderator. Now a write to ANOTHER team member's row needs team.manage
-- (admin). Your own row is unaffected (own-row policy, and `id = auth.uid()` below).
--
--   * Policies profiles_update_staff / mindsetter_profiles_update_staff: users.manage AND
--     (own row OR team.manage OR the target has no staff_roles row). The staff_roles check is
--     a plain subquery inside the policy (staff read staff_roles through its own RLS policy),
--     so no helper callable by anon/authenticated and no uid lookup is exposed.
--   * Guard triggers (staff-only columns, page_hidden, industry status, is_public): the
--     users.manage bypass goes through staff_may_write_profile(uuid), a definer helper with
--     EXECUTE revoked from public/anon/authenticated (triggers run as the definer, policies
--     do not use it). A manager touching a team member's staff-only column therefore gets the
--     normal "Only staff may change ..." error even if some definer path bypassed the policy.
--   * Storage admin_profile_media_*: same rule on the first path segment (the profile uuid).
--
-- Idempotent.
-- =============================================================================

create or replace function public.staff_may_write_profile(p_target uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.staff_can(auth.uid(), 'users.manage')
     and (
       p_target is not distinct from auth.uid()
       or public.staff_can(auth.uid(), 'team.manage')
       or not exists (select 1 from public.staff_roles sr where sr.user_id = p_target)
     );
$$;

comment on function public.staff_may_write_profile(uuid) is
  'Internal (guard triggers only): the caller has users.manage and, when the target profile belongs to a team member other than the caller, also team.manage. Execute revoked from clients.';

revoke all on function public.staff_may_write_profile(uuid) from public, anon, authenticated;

create or replace function public.guard_profiles_protected_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.staff_may_write_profile(new.id)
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
  if public.staff_may_write_profile(new.id) or auth.role() = 'service_role' then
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
  if public.staff_may_write_profile(new.id) or auth.role() = 'service_role' then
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
     or public.staff_may_write_profile(new.id)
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

create or replace function public.guard_mindsetter_profiles_is_public()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.staff_may_write_profile(new.id)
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

revoke all on function public.guard_profiles_protected_columns() from public, anon, authenticated;
revoke all on function public.guard_profiles_photo_requirement_waived() from public, anon, authenticated;
revoke all on function public.guard_profiles_industry_custom_status() from public, anon, authenticated;
revoke all on function public.guard_profiles_page_hidden() from public, anon, authenticated;
revoke all on function public.guard_mindsetter_profiles_is_public() from public, anon, authenticated;

alter policy "profiles_update_staff" on public.profiles
  using (
    public.staff_can(auth.uid(), 'users.manage')
    and (
      id = auth.uid()
      or public.staff_can(auth.uid(), 'team.manage')
      or not exists (select 1 from public.staff_roles sr where sr.user_id = profiles.id)
    )
  )
  with check (
    public.staff_can(auth.uid(), 'users.manage')
    and (
      id = auth.uid()
      or public.staff_can(auth.uid(), 'team.manage')
      or not exists (select 1 from public.staff_roles sr where sr.user_id = profiles.id)
    )
  );

alter policy "mindsetter_profiles_update_staff" on public.mindsetter_profiles
  using (
    public.staff_can(auth.uid(), 'users.manage')
    and (
      id = auth.uid()
      or public.staff_can(auth.uid(), 'team.manage')
      or not exists (select 1 from public.staff_roles sr where sr.user_id = mindsetter_profiles.id)
    )
  )
  with check (
    public.staff_can(auth.uid(), 'users.manage')
    and (
      id = auth.uid()
      or public.staff_can(auth.uid(), 'team.manage')
      or not exists (select 1 from public.staff_roles sr where sr.user_id = mindsetter_profiles.id)
    )
  );

-- Storage: same rule on the profile uuid = first path segment
drop policy if exists "admin_profile_media_select" on storage.objects;
create policy "admin_profile_media_select"
  on storage.objects for select to authenticated
  using (
    public.staff_can((select auth.uid()), 'users.manage') and (((storage.foldername(name))[1] = (select auth.uid())::text) or public.staff_can((select auth.uid()), 'team.manage') or not exists (select 1 from public.staff_roles sr where sr.user_id::text = (storage.foldername(name))[1]))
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
    public.staff_can((select auth.uid()), 'users.manage') and (((storage.foldername(name))[1] = (select auth.uid())::text) or public.staff_can((select auth.uid()), 'team.manage') or not exists (select 1 from public.staff_roles sr where sr.user_id::text = (storage.foldername(name))[1]))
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
    public.staff_can((select auth.uid()), 'users.manage') and (((storage.foldername(name))[1] = (select auth.uid())::text) or public.staff_can((select auth.uid()), 'team.manage') or not exists (select 1 from public.staff_roles sr where sr.user_id::text = (storage.foldername(name))[1]))
    and (
      (bucket_id = 'avatars' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/avatar\.(jpg|png)$')
      or (bucket_id = 'avatar-originals' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/original$')
      or (bucket_id = 'covers' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/promo-thumb-[0-9]+-[a-z0-9]+\.(png|jpg|webp)$')
      or (bucket_id = 'reel-life' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/reel-[0-9]+-[a-z0-9]+\.(jpg|png)$')
    )
  )
  with check (
    public.staff_can((select auth.uid()), 'users.manage') and (((storage.foldername(name))[1] = (select auth.uid())::text) or public.staff_can((select auth.uid()), 'team.manage') or not exists (select 1 from public.staff_roles sr where sr.user_id::text = (storage.foldername(name))[1]))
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
    public.staff_can((select auth.uid()), 'users.manage') and (((storage.foldername(name))[1] = (select auth.uid())::text) or public.staff_can((select auth.uid()), 'team.manage') or not exists (select 1 from public.staff_roles sr where sr.user_id::text = (storage.foldername(name))[1]))
    and (bucket_id in ('covers', 'reel-life') and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[^/]+$')
  );

