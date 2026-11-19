-- =============================================================================
-- Catalog requests — "Didn't find what you're looking for?" form on /explore
-- =============================================================================
-- The request form at the bottom of the catalog (Figma "Catalog", `1532:19385` desktop,
-- `1796:40729` mobile; client call of 13.11.2026: the catalog's first step ships "with this
-- form"). Anyone can send one, guests included: what they need, an email and optionally a
-- LinkedIn / Instagram profile. The team reads them in the admin panel (/admin/requests).
--
-- Same write path as `ambassador_applications` / `homepage_waitlist`: the Server Action
-- (`submitCatalogRequest`) inserts through the SERVICE-ROLE client only, so there is no
-- client INSERT policy at all — a direct anon/authenticated insert fails RLS (42501).
-- Admins read, triage (`status`) and delete; nobody else sees a row. Admin-only via
-- `is_admin()` (20261114120000_staff_admin_panel.sql), like every new admin-panel object.
--
-- No email is sent by the database or the action: requests are read in the admin panel.
-- =============================================================================

create table public.catalog_requests (
  id               uuid primary key default gen_random_uuid(),

  -- The sender's account when they were signed in, taken from the session by the action
  -- (never from the form). NULL = guest. `on delete set null`: the request survives the account.
  user_id          uuid references public.profiles (id) on delete set null,

  request          text not null
                     check (char_length(trim(request)) > 0 and char_length(request) <= 2000),

  -- Contact address as typed (a signed-in sender may give another one). Lower-cased by the
  -- action; same format/length guard as the other public forms.
  email            text not null
                     check (
                       char_length(email) <= 254
                       and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'
                     ),

  -- "LinkedIn or Instagram Profile": an https link or an @handle, optional.
  social_profile   text
                     check (social_profile is null or char_length(social_profile) <= 300),

  -- What the sender was looking at: the catalog address rebuilt by the action from the parsed
  -- search and filters (e.g. `/explore?tab=members&q=anna`), never the raw client string.
  catalog_context  text
                     check (
                       catalog_context is null
                       or (char_length(catalog_context) <= 600 and catalog_context like '/explore%')
                     ),

  locale           text not null default 'en' check (locale in ('en', 'es')),

  status           text not null default 'new'
                     check (status in ('new', 'in_progress', 'done')),

  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

comment on table public.catalog_requests is
  'Submissions of the "Didn''t find what you''re looking for?" form on /explore (18.11.2026). Written only by the submitCatalogRequest Server Action via the service-role client; admins (is_admin) read, change status and delete. No client write policies.';

comment on column public.catalog_requests.user_id is
  'Sender''s account at submit time, from the session (never from the form). NULL = guest.';

comment on column public.catalog_requests.catalog_context is
  'Catalog URL state when the form was sent, rebuilt server-side from the parsed tab/search/filters.';

create index catalog_requests_created_at_idx on public.catalog_requests (created_at desc);
create index catalog_requests_status_idx on public.catalog_requests (status);
create index catalog_requests_user_id_idx on public.catalog_requests (user_id);

create trigger set_catalog_requests_updated_at
  before update on public.catalog_requests
  for each row execute function public.set_updated_at();

alter table public.catalog_requests enable row level security;

-- No INSERT policy: the Server Action writes through the service role (bypasses RLS).

create policy "catalog_requests_select_admin" on public.catalog_requests
  for select to authenticated
  using (public.is_admin(auth.uid()));

create policy "catalog_requests_update_admin" on public.catalog_requests
  for update to authenticated
  using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

create policy "catalog_requests_delete_admin" on public.catalog_requests
  for delete to authenticated
  using (public.is_admin(auth.uid()));

-- Table privileges on top of RLS: guests get nothing; signed-in clients can't insert, and an
-- admin's update can only touch `status` (the sender's text stays as sent).
revoke all on public.catalog_requests from anon;
revoke insert, update, truncate, references, trigger on public.catalog_requests from authenticated;
grant update (status) on public.catalog_requests to authenticated;

-- -----------------------------------------------------------------------------
-- Activity log: a staff status change writes staff_audit_log in the same transaction
-- -----------------------------------------------------------------------------
create or replace function public.audit_catalog_request_change()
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
  if new.status is distinct from old.status then
    insert into public.staff_audit_log (actor_id, target_user_id, target_ref, action, details)
    values (
      v_actor, new.user_id, new.id::text, 'catalog_request.status',
      jsonb_build_object('from', old.status, 'status', new.status, 'email', new.email)
    );
  end if;
  return new;
end;
$$;

comment on function public.audit_catalog_request_change() is
  'AFTER UPDATE trigger on catalog_requests: a staff status change writes a staff_audit_log row (catalog_request.status) in the same transaction. Non-staff updates are ignored.';

revoke all on function public.audit_catalog_request_change() from public, anon, authenticated;

create trigger audit_catalog_request_change
  after update on public.catalog_requests
  for each row execute function public.audit_catalog_request_change();
