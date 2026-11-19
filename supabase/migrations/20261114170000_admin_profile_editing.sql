-- =============================================================================
-- Admin panel: admins edit any member's profile (14.11.2026, owner's request
-- "щоб адмін міг редагувати профілі усіх користувачів", all sections).
--
-- The admin opens the SAME section editors the member has in their cabinet, and the
-- same Server Actions save them — with the target's id, accepted only from an admin
-- (`lib/profile/edit-subject.ts`). Everything goes through the admin's OWN session, no
-- service role, so the database has to allow it:
--
--   1. Table rows — nothing to add: `profiles_update_staff` and
--      `mindsetter_profiles_update_staff` (initial schema) already let staff update any
--      row, and the column guards let staff through.
--   2. Storage — the four buckets a profile's media lives in only let a member touch
--      their OWN folder. Admins get access to every member's folder in exactly these
--      buckets, and only to the object names the section editors themselves create
--      (security review 14.11: no arbitrary files, no bypassing the owner-only
--      `{uid}/original` shape of 20261031160000):
--        avatars           — `{uid}/avatar.jpg|png` (the cropped photo; public read already),
--        avatar-originals  — `{uid}/original` (the uncropped original behind "Edit photo";
--                            read/write only — an admin never deletes it),
--        covers            — `{uid}/promo-thumb-{ts}-{rand}.png|jpg|webp` (promo cover),
--        reel-life         — `{uid}/reel-{ts}-{rand}.jpg|png` (Reel Life gallery).
--      Reading and deleting in `covers` / `reel-life` cover any file in a member's folder,
--      so older uploads still show in the editor (and are not silently dropped on save) and
--      can be removed.
--   3. Activity log — every admin edit of someone else's profile is recorded as
--      `user.profile_edit` with the names of the columns that changed (and, for a nickname
--      change, the old and new nickname — it is the public URL), by the database in the same
--      transaction (same model as `audit_staff_change()`, 20261114120000).
--
-- Idempotent: safe to re-run via `npm run db:push`.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Storage: admin access to profile media
-- -----------------------------------------------------------------------------
drop policy if exists "admin_profile_media_select" on storage.objects;
create policy "admin_profile_media_select"
  on storage.objects for select to authenticated
  using (
    public.is_admin((select auth.uid()))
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
    public.is_admin((select auth.uid()))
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
    public.is_admin((select auth.uid()))
    and (
      (bucket_id = 'avatars' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/avatar\.(jpg|png)$')
      or (bucket_id = 'avatar-originals' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/original$')
      or (bucket_id = 'covers' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/promo-thumb-[0-9]+-[a-z0-9]+\.(png|jpg|webp)$')
      or (bucket_id = 'reel-life' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/reel-[0-9]+-[a-z0-9]+\.(jpg|png)$')
    )
  )
  with check (
    public.is_admin((select auth.uid()))
    and (
      (bucket_id = 'avatars' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/avatar\.(jpg|png)$')
      or (bucket_id = 'avatar-originals' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/original$')
      or (bucket_id = 'covers' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/promo-thumb-[0-9]+-[a-z0-9]+\.(png|jpg|webp)$')
      or (bucket_id = 'reel-life' and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/reel-[0-9]+-[a-z0-9]+\.(jpg|png)$')
    )
  );

-- Only the two galleries: a replaced/removed promo cover or Reel Life photo is cleaned up by
-- the editor. The avatar is overwritten in place and the original is never deleted by an admin.
drop policy if exists "admin_profile_media_delete" on storage.objects;
create policy "admin_profile_media_delete"
  on storage.objects for delete to authenticated
  using (
    public.is_admin((select auth.uid()))
    and (bucket_id in ('covers', 'reel-life') and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[^/]+$')
  );

-- -----------------------------------------------------------------------------
-- 2. Activity log: staff edits of someone else's profile content
-- -----------------------------------------------------------------------------
-- Moderation and bookkeeping columns are left out: they already have their own log rows
-- (`audit_staff_change()`: verify, block, photo waiver, own-industry decision, publish) or
-- are not content (`updated_at`, wizard progress, the verification deadline/restriction the
-- verify action resets). Anything else that changed is listed, so the log answers "what did
-- the admin change on this profile" without storing the old or new text itself.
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
      'is_blocked', 'photo_requirement_waived', 'industry_custom_status'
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
  'AFTER UPDATE trigger on profiles / mindsetter_profiles: when a staff member changes content columns of SOMEONE ELSE''s row (admin profile editing, 14.11.2026), writes one staff_audit_log row user.profile_edit with the changed column names (plus old/new username when the nickname changed). Moderation columns are skipped — audit_staff_change() logs those.';

revoke all on function public.audit_staff_profile_edit() from public, anon, authenticated;

drop trigger if exists audit_staff_profile_edit on public.profiles;
create trigger audit_staff_profile_edit
  after update on public.profiles
  for each row execute function public.audit_staff_profile_edit();

drop trigger if exists audit_staff_profile_edit on public.mindsetter_profiles;
create trigger audit_staff_profile_edit
  after update on public.mindsetter_profiles
  for each row execute function public.audit_staff_profile_edit();
