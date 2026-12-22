-- =============================================================================================
-- Country code for old profiles (22.12.2026, found in the full dev check).
--
-- Profiles saved before the code-backed country picker (05.08.2026) have a country NAME only. The
-- catalog's country filter works on `country_code`, so it skipped those people. Fill the code in
-- where the stored name matches the reference list exactly (case and spaces aside); anything else
-- stays as it is. City/region identifiers are not guessed.
-- =============================================================================================

update public.profiles p
set country_code = c.iso2
from public.geo_countries c
where p.country_code is null
  and p.country is not null
  and lower(btrim(p.country)) = lower(c.name);
