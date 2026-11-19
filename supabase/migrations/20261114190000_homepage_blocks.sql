-- =============================================================================
-- Home page editing from the admin panel (14.11.2026, owner's request "зроби ще
-- редагування головної сторінки": texts, cards & lists, links & video, real people in
-- Top Mindsetters; EN and ES separately; changes go live on save).
--
-- One row per home page block. A row holds only what the admin CHANGED — the site keeps
-- rendering its built-in copy (`messages/{en,es}.json`, `home.main.*`) for everything
-- else, and `lib/home-content/*` merges the two at request time. Deleting nothing is ever
-- needed: clearing a field in the editor removes its override.
--
--   content.texts         { "<path under home.main>": { "en"?: text, "es"?: text } }
--   content.lists         { "<list path>": [ item, ... ] }  (FAQ, cards, chips — both
--                          languages in one item so order, photo and link stay in step)
--   content.videoUrl      the "What is Mindsetis" video (block whatIsMindsetis)
--   content.mindsetterIds Top Mindsetters chosen by the admin (block topMindsetters)
--   block 'links'         the footer's social links
--
-- Reads are public (the home page and the footer are public); writes are admins only, and
-- every change is logged (`home.edit`) by the database in the same transaction, like the
-- rest of the admin panel (20261114120000). The server validates the shape (Zod) before it
-- writes; the CHECKs here only stop a malformed or oversized row.
--
-- Idempotent: safe to re-run via `npm run db:push`.
-- =============================================================================

create table if not exists public.homepage_blocks (
  id          uuid primary key default gen_random_uuid(),
  block       text not null unique
                check (block in (
                  'hero', 'whatIsMindsetis', 'threeWays', 'aiSearch', 'topMindsetters',
                  'events', 'originals', 'ambassadors', 'faq', 'links'
                )),
  content     jsonb not null default '{}'::jsonb
                check (jsonb_typeof(content) = 'object' and pg_column_size(content) < 262144),
  updated_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

comment on table public.homepage_blocks is
  'Admin overrides of the public home page (admin panel, 14.11.2026): one row per block, holding only what an admin changed; the site falls back to its built-in copy for the rest. Public read; admins write; every change logged as home.edit.';

drop trigger if exists set_homepage_blocks_updated_at on public.homepage_blocks;
create trigger set_homepage_blocks_updated_at
  before update on public.homepage_blocks
  for each row execute function public.set_updated_at();

alter table public.homepage_blocks enable row level security;

drop policy if exists "homepage_blocks_read" on public.homepage_blocks;
create policy "homepage_blocks_read" on public.homepage_blocks
  for select to anon, authenticated
  using (true);

drop policy if exists "homepage_blocks_insert_admin" on public.homepage_blocks;
create policy "homepage_blocks_insert_admin" on public.homepage_blocks
  for insert to authenticated
  with check (public.is_admin((select auth.uid())));

drop policy if exists "homepage_blocks_update_admin" on public.homepage_blocks;
create policy "homepage_blocks_update_admin" on public.homepage_blocks
  for update to authenticated
  using (public.is_admin((select auth.uid())))
  with check (public.is_admin((select auth.uid())));

-- No DELETE policy: an emptied block is an empty `content`, not a missing row.

-- -----------------------------------------------------------------------------
-- Who changed it (never taken from the client) + the activity log
-- -----------------------------------------------------------------------------
create or replace function public.stamp_homepage_block()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.updated_by := auth.uid();
  return new;
end;
$$;

revoke all on function public.stamp_homepage_block() from public, anon, authenticated;

drop trigger if exists stamp_homepage_block on public.homepage_blocks;
create trigger stamp_homepage_block
  before insert or update on public.homepage_blocks
  for each row execute function public.stamp_homepage_block();

create or replace function public.audit_homepage_block()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
begin
  if v_actor is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.content is not distinct from old.content then
    return new;
  end if;

  insert into public.staff_audit_log (actor_id, target_ref, action, details)
  values (v_actor, new.block, 'home.edit', jsonb_build_object('block', new.block));
  return new;
end;
$$;

comment on function public.audit_homepage_block() is
  'AFTER INSERT/UPDATE trigger on homepage_blocks: one staff_audit_log row home.edit (target_ref = block) per real change. Only admins can write the table (RLS), so every logged actor is an admin.';

revoke all on function public.audit_homepage_block() from public, anon, authenticated;

drop trigger if exists audit_homepage_block on public.homepage_blocks;
create trigger audit_homepage_block
  after insert or update on public.homepage_blocks
  for each row execute function public.audit_homepage_block();
