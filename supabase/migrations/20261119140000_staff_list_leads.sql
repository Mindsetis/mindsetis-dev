-- =============================================================================
-- Admin → Leads: where each /join email got to in registration (admins only)
-- =============================================================================
-- Owner's request 19.11.2026: Leads = the emails typed on `/join` ("Apply to Join",
-- `recordSignupIntent`), and the admin should see whether each person actually registered.
-- `leads.registered` is a stored flag set by the sign-up action the moment the account is
-- created — before the email is confirmed, and never updated after — so it can't tell a person
-- who never opened the confirmation mail from one who finished the profile.
--
-- `staff_list_leads(...)` works the status out live, per row, from the account that has the same
-- email (`auth.users`, hence SECURITY DEFINER — like `staff_list_users`):
--   * 'no_account'  — only the email was typed, no account with it;
--   * 'unconfirmed' — account created, email not confirmed yet;
--   * 'confirmed'   — email confirmed, Member profile not finished;
--   * 'completed'   — Member profile finished (onboarding_step >= 3, the app's MEMBER_COMPLETE in
--                     lib/auth/onboarding-progress.ts) or already a Mindsetter.
-- Search (email, LIKE wildcards escaped), status filter, paging with a window total. Raises 42501
-- for anyone who is not an admin. The table itself and its policies are unchanged.
--
-- Do not edit after it has been applied — add a new migration instead.
-- =============================================================================

create or replace function public.staff_list_leads(
  p_search text default null,
  p_status text default null,
  p_limit  int  default 50,
  p_offset int  default 0
)
returns table (
  email        text,
  created_at   timestamptz,
  user_id      uuid,
  status       text,
  signed_up_at timestamptz,
  total_count  bigint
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
  if not public.is_admin(auth.uid()) then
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

comment on function public.staff_list_leads(text, text, int, int) is
  'Admin → Leads: each /join lead with its live registration status from the account of the same email (no_account / unconfirmed / confirmed / completed = Member profile finished or Mindsetter), the account''s id and creation time, search/status filter/paging and a window total. SECURITY DEFINER because auth.users is not readable through RLS; raises 42501 for non-admins. Executable by authenticated only.';

revoke all on function public.staff_list_leads(text, text, int, int) from public, anon;
grant execute on function public.staff_list_leads(text, text, int, int) to authenticated;
