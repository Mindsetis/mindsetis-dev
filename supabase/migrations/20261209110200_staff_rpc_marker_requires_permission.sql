-- =============================================================================
-- Defense in depth (09.12.2026, follow-up to 20261209110100): the transaction-local marker
-- mindsetis.staff_rpc (page:<uuid> / industry:<uuid> / catalog:<uuid>) is accepted by the
-- guard triggers only together with users.moderate of the caller. A session that could run
-- raw SQL and set_config the marker itself still cannot change its own page_hidden /
-- industry_custom_status / mindsetter_profiles.is_public / catalog_status. The RPCs that set
-- the marker already require users.moderate, so their behaviour is unchanged; service_role
-- and no-JWT paths are unchanged. Bodies = the live ones, only the marker checks differ.
-- Idempotent.
-- =============================================================================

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
     and public.staff_can(auth.uid(), 'users.moderate')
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
  if not (v_internal or (v_marker = 'catalog:' || new.id::text and public.staff_can(auth.uid(), 'users.moderate'))) then
    if tg_op = 'INSERT' then
      new.catalog_status := 'pending';
    else
      new.catalog_status := old.catalog_status;
    end if;
  end if;

  if auth.role() = 'service_role'
     or public.staff_may_write_profile(new.id)
     or (tg_op = 'UPDATE' and v_marker = 'page:' || new.id::text and public.staff_can(auth.uid(), 'users.moderate'))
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
     or (tg_op = 'UPDATE' and current_setting('mindsetis.staff_rpc', true) = 'page:' || new.id::text and public.staff_can(auth.uid(), 'users.moderate'))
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

revoke all on function public.guard_profiles_industry_custom_status() from public, anon, authenticated;
revoke all on function public.guard_profiles_page_hidden() from public, anon, authenticated;
revoke all on function public.guard_mindsetter_profiles_is_public() from public, anon, authenticated;
