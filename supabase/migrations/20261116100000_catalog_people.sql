-- =============================================================================
-- People catalog ("Explore Mindsetis"): open to everyone, guests included
-- =============================================================================
-- Owner's decision 16.11.2026: the catalog is open to EVERYONE, guests included, with both tabs
-- (Mindsetters and Members).
--
-- Why a function and not a policy change: `profiles_read` lets anon read only published
-- Mindsetters (`is_public_mindsetter(id)`); Member rows are sign-in only and MUST stay that way
-- for direct table reads (and `/members/[username]` full pages stay sign-in only). So the catalog
-- reads through SECURITY DEFINER functions that return ONLY the card fields below — nothing else
-- from the profile (bio, socials, about, timezone, verification deadline, ...) leaves them.
-- No existing table or RLS policy is touched.
--
-- Visibility (who is listed at all), shared by both public functions via one internal helper:
--   * not blocked, auth email confirmed, non-empty full_name and a username,
--   * has a photo OR photo_requirement_waived,
--   * 'mindsetter' tab = is_public_mindsetter(id); 'member' tab = NOT is_public_mindsetter(id)
--     (plain members and not-yet-published Mindsetters), so every visible person is in exactly one tab.
--
-- profiles.country_code is char(2), ISO alpha-2 (upper case per geo_countries.iso2); input is
-- upper-cased/trimmed and compared case-insensitively anyway.
--
-- Do not edit after it has been applied — add a new migration instead.
-- =============================================================================

-- Internal helper: visible people of one tab, with the card fields (+ interests/created_at for
-- filtering/ordering). Not callable by clients.
create or replace function public.catalog_visible_people(p_kind text)
returns table (
  id uuid,
  username text,
  full_name text,
  last_name text,
  avatar_url text,
  role text,
  company text,
  city text,
  region_name text,
  country text,
  country_code text,
  industries text[],
  industry_custom text,
  languages text[],
  interests text[],
  topics text[],
  is_verified boolean,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.id,
    p.username::text,
    btrim(p.full_name),
    p.last_name,
    p.avatar_url,
    p.role,
    p.company,
    p.city,
    p.region_name,
    p.country,
    p.country_code::text,
    coalesce(p.industries, '{}'::text[]),
    case when p.industry_custom_status = 'approved' then p.industry_custom else null end,
    coalesce(p.languages, '{}'::text[]),
    coalesce(p.interests, '{}'::text[]),
    case
      when p_kind = 'mindsetter'
        and mp.help_with is not null
        and jsonb_typeof(mp.help_with) = 'array'
      then coalesce(
        (
          select array_agg(btrim(e.elem ->> 'title') order by e.ord)
          from jsonb_array_elements(mp.help_with) with ordinality as e(elem, ord)
          where jsonb_typeof(e.elem) = 'object'
            and btrim(coalesce(e.elem ->> 'title', '')) <> ''
        ),
        '{}'::text[]
      )
      else '{}'::text[]
    end,
    (p.verification_status = 'verified'),
    p.created_at
  from public.profiles p
  join auth.users u on u.id = p.id
  left join public.mindsetter_profiles mp on mp.id = p.id
  where p_kind in ('mindsetter', 'member')
    and p.is_blocked = false
    and u.email_confirmed_at is not null
    and btrim(coalesce(p.full_name, '')) <> ''
    and coalesce(p.username, '') <> ''
    and (coalesce(p.avatar_url, '') <> '' or p.photo_requirement_waived = true)
    and (
      (p_kind = 'mindsetter' and public.is_public_mindsetter(p.id))
      or (p_kind = 'member' and not public.is_public_mindsetter(p.id))
    );
$$;

comment on function public.catalog_visible_people(text) is
  'Internal helper for catalog_people / catalog_countries: the people visible in one catalog tab (''mindsetter'' | ''member'') with the card fields. Execute is revoked from clients; only the two public definer functions call it.';

revoke all on function public.catalog_visible_people(text) from public, anon, authenticated;

-- Public: paged, filtered card list.
create or replace function public.catalog_people(
  p_kind text,
  p_search text default null,
  p_industries text[] default null,
  p_interests text[] default null,
  p_countries text[] default null,
  p_languages text[] default null,
  p_limit int default 24,
  p_offset int default 0
)
returns table (
  id uuid,
  username text,
  full_name text,
  last_name text,
  avatar_url text,
  role text,
  company text,
  city text,
  region_name text,
  country text,
  country_code text,
  industries text[],
  industry_custom text,
  languages text[],
  topics text[],
  is_verified boolean,
  total_count bigint
)
language sql
stable
security definer
set search_path = public
as $$
  with q as (
    select
      nullif(
        btrim(
          regexp_replace(
            left(btrim(coalesce(p_search, '')), 100),
            '^@', ''
          )
        ),
        ''
      ) as s
  ),
  pat as (
    select
      case
        when q.s is null then null
        else '%' || replace(replace(replace(q.s, '\', '\\'), '%', '\%'), '_', '\_') || '%'
      end as pattern
    from q
  ),
  f as (
    select
      nullif((select array_agg(x) from unnest(p_industries[1:50]) x), '{}') as industries,
      nullif((select array_agg(x) from unnest(p_interests[1:50]) x), '{}') as interests,
      nullif((select array_agg(x) from unnest(p_languages[1:50]) x), '{}') as languages,
      nullif(
        (select array_agg(upper(btrim(x))) from unnest(p_countries[1:50]) x),
        '{}'
      ) as countries
  )
  select
    v.id, v.username, v.full_name, v.last_name, v.avatar_url, v.role, v.company,
    v.city, v.region_name, v.country, v.country_code,
    v.industries, v.industry_custom, v.languages, v.topics, v.is_verified,
    count(*) over () as total_count
  from public.catalog_visible_people(p_kind) v
  cross join pat
  cross join f
  where
    (
      pat.pattern is null
      or (v.full_name || ' ' || coalesce(v.last_name, '')) ilike pat.pattern
      or v.username ilike pat.pattern
      or coalesce(v.role, '') ilike pat.pattern
      or coalesce(v.company, '') ilike pat.pattern
      or exists (select 1 from unnest(v.topics) t where t ilike pat.pattern)
    )
    and (f.industries is null or v.industries && f.industries)
    and (f.interests is null or v.interests && f.interests)
    and (f.languages is null or v.languages && f.languages)
    and (f.countries is null or upper(v.country_code) = any (f.countries))
  order by
    v.is_verified desc,
    (cardinality(v.topics) > 0) desc,
    v.created_at desc nulls last,
    v.id
  limit greatest(1, least(coalesce(p_limit, 24), 48))
  offset greatest(0, least(coalesce(p_offset, 0), 5000));
$$;

comment on function public.catalog_people(text, text, text[], text[], text[], text[], int, int) is
  'Open (guest-readable) people catalog. Returns only card fields for people visible in the given tab; industry_custom only when approved. Replaces direct profile reads for the catalog so Member rows stay sign-in only. See 20261116100000.';

-- Public: countries present in a tab (for the Country filter).
create or replace function public.catalog_countries(p_kind text)
returns table (country_code text, country text, people bigint)
language sql
stable
security definer
set search_path = public
as $$
  select
    upper(v.country_code) as country_code,
    min(v.country) as country,
    count(*) as people
  from public.catalog_visible_people(p_kind) v
  where coalesce(v.country_code, '') <> ''
    and coalesce(v.country, '') <> ''
  group by upper(v.country_code)
  order by min(v.country), upper(v.country_code);
$$;

comment on function public.catalog_countries(text) is
  'Distinct countries among people visible in a catalog tab (no other filters), ordered by country name. Fills the catalog Country filter.';

revoke all on function public.catalog_people(text, text, text[], text[], text[], text[], int, int) from public;
revoke all on function public.catalog_countries(text) from public;
grant execute on function public.catalog_people(text, text, text[], text[], text[], text[], int, int) to anon, authenticated;
grant execute on function public.catalog_countries(text) to anon, authenticated;
