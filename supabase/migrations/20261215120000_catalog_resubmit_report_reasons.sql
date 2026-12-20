-- =============================================================================
-- "Send for review again" + four more report reasons (client call 10.12.2026,
-- docs/call-2026-12-10-plan.md, items 5 and 9).
--
--   1. profile_catalog_reviews.resubmitted_at: the rejected person asked for another look.
--      catalog_status deliberately STAYS 'rejected', so the page remains hidden until the team
--      decides (a move back to 'pending' would make it public by direct link at once).
--   2. request_catalog_review(): the person's own request, once per rejection.
--   3. my_catalog_review(): + resubmitted_at; nothing for a blocked account.
--   4. admin_review_profile(): any decision clears resubmitted_at; the double-click no-op does
--      not apply to a profile that was sent again.
--   5. staff_list_users() / staff_catalog_pending_count(): such profiles are in the review queue.
--   6. session_reports.reason: + late_or_left_early, inappropriate, spam_or_payment,
--      recorded_without_permission.
--
-- Function bodies are the previous ones with only the marked changes. Compatible with the code
-- that is already deployed (same arguments; extra result columns).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Column
-- -----------------------------------------------------------------------------
alter table public.profile_catalog_reviews
  add column if not exists resubmitted_at timestamptz;

comment on column public.profile_catalog_reviews.resubmitted_at is
  'When the person asked for another review after a rejection (request_catalog_review()); cleared by the next decision. Null = not asked.';

-- -----------------------------------------------------------------------------
-- 2. request_catalog_review
-- -----------------------------------------------------------------------------
create or replace function public.request_catalog_review()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_status  text;
  v_blocked boolean;
  v_rows    integer;
begin
  if v_uid is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;

  -- Same lock order as admin_review_profile(): a decision and a request can't interleave.
  select p.catalog_status, p.is_blocked into v_status, v_blocked
  from public.profiles p where p.id = v_uid for update;
  if not found then
    raise exception 'profile not found' using errcode = 'P0002';
  end if;
  if v_blocked then
    raise exception 'account is blocked' using errcode = '42501';
  end if;
  if v_status <> 'rejected' then
    return 'not_rejected';
  end if;

  insert into public.profile_catalog_reviews (profile_id, resubmitted_at)
  values (v_uid, now())
  on conflict (profile_id) do update
    set resubmitted_at = excluded.resubmitted_at
    where profile_catalog_reviews.resubmitted_at is null;
  get diagnostics v_rows = row_count;

  return case when v_rows = 1 then 'sent' else 'already_sent' end;
end;
$$;

comment on function public.request_catalog_review() is
  'The caller asks the team to look at their REJECTED profile again: sets profile_catalog_reviews.resubmitted_at once per rejection (catalog_status stays rejected, the page stays hidden). Returns sent | already_sent | not_rejected; 42501 for anon or a blocked account. Takes no arguments: only the caller''s own profile. Executable by authenticated only.';

revoke all on function public.request_catalog_review() from public, anon;
grant execute on function public.request_catalog_review() to authenticated;

-- -----------------------------------------------------------------------------
-- 3. my_catalog_review (+ resubmitted_at, not for blocked accounts)
-- -----------------------------------------------------------------------------
drop function if exists public.my_catalog_review();

create function public.my_catalog_review()
returns table (status text, note text, ready boolean, resubmitted_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.catalog_status::text,
    case when p.catalog_status = 'rejected' then r.note else null end,
    public.profile_catalog_ready(p.id),
    case when p.catalog_status = 'rejected' then r.resubmitted_at else null end
  from public.profiles p
  left join public.profile_catalog_reviews r on r.profile_id = p.id
  where p.id = auth.uid()
    and not p.is_blocked;
$$;

comment on function public.my_catalog_review() is
  'The caller''s own catalog moderation state: status (pending | approved | rejected), note (the rejection reason, only while rejected), ready (profile_catalog_ready: the profile meets every catalog condition except the moderation decision) and resubmitted_at (asked for another review after the rejection). One row for a signed-in user, none for anon or a blocked account. Executable by authenticated only.';

revoke all on function public.my_catalog_review() from public, anon;
grant execute on function public.my_catalog_review() to authenticated;

-- -----------------------------------------------------------------------------
-- 4. admin_review_profile (resubmitted_at)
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
  v_resubmitted timestamptz;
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

  select r.reviewed_at, r.reviewed_by, r.note, r.resubmitted_at
    into v_old_at, v_old_by, v_old_note, v_resubmitted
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

  -- Same decision and note again (double click): nothing to change, log or send. A profile that
  -- was sent for review again always gets a real decision, even with the same note.
  if p.catalog_status = p_decision
     and v_old_note is not distinct from v_new_note
     and v_resubmitted is null
  then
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
        note = excluded.note,
        resubmitted_at = null;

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

-- -----------------------------------------------------------------------------
-- 5. Review queue: staff_list_users, staff_catalog_pending_count
-- -----------------------------------------------------------------------------
drop function if exists public.staff_list_users(text, text, text, boolean, boolean, boolean, uuid, integer, integer, text);

create function public.staff_list_users(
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
  catalog_ready boolean,
  catalog_resubmitted_at timestamptz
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
    public.profile_catalog_ready(p.id),
    -- Only while the profile is still rejected: an old value must never look like a new request.
    case when p.catalog_status = 'rejected' then cr.resubmitted_at else null end
  from public.profiles p
  join auth.users u on u.id = p.id
  left join public.mindsetter_profiles mp on mp.id = p.id
  left join public.staff_roles sr on sr.user_id = p.id
  left join public.profile_catalog_reviews cr on cr.profile_id = p.id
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
      or (
        p_catalog_status = 'pending' and p.catalog_status = 'rejected'
        and cr.resubmitted_at is not null and not p.is_blocked
      )
      or (p_catalog_status <> 'pending' and p.catalog_status = p_catalog_status)
    )
  order by p.created_at desc
  limit greatest(1, least(coalesce(p_limit, 50), 200))
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

comment on function public.staff_list_users(text, text, text, boolean, boolean, boolean, uuid, integer, integer, text) is
  'Admin panel user directory: profiles + auth.users email/last sign-in + publication + staff role + catalog moderation (catalog_status, catalog_ready, catalog_resubmitted_at), with search/filters/paging and a window total. p_catalog_status = ''pending'' is the review queue: pending AND catalog_ready, or rejected and sent for review again (not blocked). SECURITY DEFINER because auth.users is not readable through RLS; raises 42501 unless the caller has users.view. Executable by authenticated only.';

revoke all on function public.staff_list_users(text, text, text, boolean, boolean, boolean, uuid, integer, integer, text) from public, anon;
grant execute on function public.staff_list_users(text, text, text, boolean, boolean, boolean, uuid, integer, integer, text) to authenticated;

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
  left join public.profile_catalog_reviews cr on cr.profile_id = p.id
  where (p.catalog_status = 'pending' and public.profile_catalog_ready(p.id))
     or (p.catalog_status = 'rejected' and cr.resubmitted_at is not null and not p.is_blocked);
  return v_count;
end;
$$;

comment on function public.staff_catalog_pending_count() is
  'Size of the catalog review queue: catalog_status = pending AND profile_catalog_ready, plus rejected profiles sent for review again (not blocked). Needs users.view (raises 42501 otherwise). Executable by authenticated only.';

-- -----------------------------------------------------------------------------
-- 6. Report reasons
-- -----------------------------------------------------------------------------
alter table public.session_reports drop constraint if exists session_reports_reason_check;
alter table public.session_reports
  add constraint session_reports_reason_check check (reason in (
    'did_not_take_place', 'no_show', 'late_or_left_early', 'technical',
    'inappropriate', 'spam_or_payment', 'recorded_without_permission', 'other'
  ));
