-- =============================================================================================
-- Blocked accounts are read-only (22.12.2026, found in the full dev check).
--
-- Blocking someone hid their page and stopped bookings, but the person could still open the
-- cabinet and save profile edits. The Server Actions now refuse (`requireActiveUser`); this is the
-- same rule in the database, so a direct API call can't get around it.
--
-- RESTRICTIVE policies are ANDed with the existing permissive ones: everything that was allowed
-- before stays allowed, minus writes by a blocked account. Reading, signing in, changing the
-- password and writing to support are not affected. Security-definer functions and the service
-- role are not affected either.
-- =============================================================================================

create or replace function public.current_account_blocked()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.is_blocked
  );
$$;

comment on function public.current_account_blocked() is
  'True when the CALLER''s own account is blocked by the team. Used by the restrictive write policies of blocked accounts; takes no argument, so it tells nothing about anyone else.';

revoke all on function public.current_account_blocked() from public, anon;
grant execute on function public.current_account_blocked() to authenticated;

-- profiles ------------------------------------------------------------------------------------
drop policy if exists profiles_blocked_no_update on public.profiles;
create policy profiles_blocked_no_update on public.profiles
  as restrictive for update to authenticated
  using (not (select public.current_account_blocked()))
  with check (not (select public.current_account_blocked()));

-- mindsetter_profiles -------------------------------------------------------------------------
drop policy if exists mindsetter_profiles_blocked_no_insert on public.mindsetter_profiles;
create policy mindsetter_profiles_blocked_no_insert on public.mindsetter_profiles
  as restrictive for insert to authenticated
  with check (not (select public.current_account_blocked()));

drop policy if exists mindsetter_profiles_blocked_no_update on public.mindsetter_profiles;
create policy mindsetter_profiles_blocked_no_update on public.mindsetter_profiles
  as restrictive for update to authenticated
  using (not (select public.current_account_blocked()))
  with check (not (select public.current_account_blocked()));

-- session_settings ----------------------------------------------------------------------------
drop policy if exists session_settings_blocked_no_insert on public.session_settings;
create policy session_settings_blocked_no_insert on public.session_settings
  as restrictive for insert to authenticated
  with check (not (select public.current_account_blocked()));

drop policy if exists session_settings_blocked_no_update on public.session_settings;
create policy session_settings_blocked_no_update on public.session_settings
  as restrictive for update to authenticated
  using (not (select public.current_account_blocked()))
  with check (not (select public.current_account_blocked()));

-- session_meeting_links -----------------------------------------------------------------------
drop policy if exists session_meeting_links_blocked_no_insert on public.session_meeting_links;
create policy session_meeting_links_blocked_no_insert on public.session_meeting_links
  as restrictive for insert to authenticated
  with check (not (select public.current_account_blocked()));

drop policy if exists session_meeting_links_blocked_no_update on public.session_meeting_links;
create policy session_meeting_links_blocked_no_update on public.session_meeting_links
  as restrictive for update to authenticated
  using (not (select public.current_account_blocked()))
  with check (not (select public.current_account_blocked()));

drop policy if exists session_meeting_links_blocked_no_delete on public.session_meeting_links;
create policy session_meeting_links_blocked_no_delete on public.session_meeting_links
  as restrictive for delete to authenticated
  using (not (select public.current_account_blocked()));

-- Storage: profile photos, covers, Reel Life, promo thumbnails (every bucket) ------------------
drop policy if exists blocked_accounts_no_insert on storage.objects;
create policy blocked_accounts_no_insert on storage.objects
  as restrictive for insert to authenticated
  with check (not (select public.current_account_blocked()));

drop policy if exists blocked_accounts_no_update on storage.objects;
create policy blocked_accounts_no_update on storage.objects
  as restrictive for update to authenticated
  using (not (select public.current_account_blocked()))
  with check (not (select public.current_account_blocked()));

drop policy if exists blocked_accounts_no_delete on storage.objects;
create policy blocked_accounts_no_delete on storage.objects
  as restrictive for delete to authenticated
  using (not (select public.current_account_blocked()));
