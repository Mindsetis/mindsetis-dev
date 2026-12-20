-- =============================================================================
-- "Send for review again" needs a complete profile (code review of 20261215120000).
--
-- request_catalog_review() is the previous body plus one check: profile_catalog_ready(). Without
-- it a person who removed the photo or a required field after a rejection could still put the
-- profile into the team's queue, which lists only complete profiles for a first review.
-- =============================================================================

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
  -- The team's queue holds complete profiles only, the same as for a first review.
  if not public.profile_catalog_ready(v_uid) then
    return 'not_ready';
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
  'The caller asks the team to look at their REJECTED profile again: sets profile_catalog_reviews.resubmitted_at once per rejection (catalog_status stays rejected, the page stays hidden). Returns sent | already_sent | not_rejected | not_ready (the profile lacks something the catalog needs); 42501 for anon or a blocked account. Takes no arguments: only the caller''s own profile. Executable by authenticated only.';

revoke all on function public.request_catalog_review() from public, anon;
grant execute on function public.request_catalog_review() to authenticated;
