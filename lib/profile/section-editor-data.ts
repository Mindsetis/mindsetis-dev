import 'server-only';

import type { HeroFormProps } from '@/components/dashboard/HeroForm';
import type { IndustryValue } from '@/lib/constants/industries';
import { INDUSTRY_VALUES } from '@/lib/constants/industries';
import type { InterestValue } from '@/lib/constants/interests';
import { INTEREST_VALUES } from '@/lib/constants/interests';
import type { LanguageValue } from '@/lib/constants/languages';
import { listCountries } from '@/lib/geo/countries';
import type { createClient } from '@/lib/supabase/server';

type ServerSupabase = Awaited<ReturnType<typeof createClient>>;

/**
 * Prefill loaders for the two section editors that need more than "select one column": Hero and
 * Reel Life. Shared by the member's cabinet (`/dashboard/profile/*`, their own id) and the admin
 * panel (`/admin/users/[id]/edit/*`, someone else's id — RLS lets an admin read it), so the two
 * editors can never prefill the same form differently.
 */

/** Everything `HeroForm` takes except where "Save & Next" goes. */
export async function loadHeroEditorData(
  supabase: ServerSupabase,
  userId: string,
): Promise<Omit<HeroFormProps, 'nextHref'>> {
  const { data: profile } = await supabase
    .from('profiles')
    .select(
      'full_name, last_name, username, country, city, country_code, region_code, region_name, city_geoname_id, timezone, bio, about, languages, interests, avatar_url, company, role, industries, industry_custom',
    )
    .eq('id', userId)
    .maybeSingle();

  // Small, stable reference data — one server query beats a client round-trip on mount. Cities
  // stay a remote search (170k rows), see `CityCombobox`.
  const countries = await listCountries();

  // The saved city is rebuilt from the profile's own denormalized snapshot + codes so the picker
  // shows it immediately instead of blanking until someone searches again.
  const initialCity =
    profile?.city_geoname_id && profile.city && profile.country_code
      ? {
          geonameId: profile.city_geoname_id,
          name: profile.city,
          regionCode: profile.region_code,
          regionName: profile.region_name,
          countryCode: profile.country_code,
          timezone: profile.timezone,
        }
      : null;

  // Unknown interest slugs (a tag removed from the catalog after this profile saved it) are
  // dropped so they can't block resubmission from a chip that isn't rendered.
  const knownInterestValues = new Set<string>(INTEREST_VALUES);
  const initialInterestIds = ((profile?.interests ?? []) as string[]).filter(
    (value): value is InterestValue => knownInterestValues.has(value),
  );

  // Same guard for stale industry slugs (a catalog entry renamed/removed after this profile
  // saved it): unknown values would fail the `z.enum` on save with no matching option visible
  // in the picker to change them, so they're dropped here rather than passed through.
  const knownIndustryValues = new Set<string>(INDUSTRY_VALUES);
  const initialIndustries = ((profile?.industries ?? []) as string[]).filter(
    (value): value is IndustryValue => knownIndustryValues.has(value),
  );

  return {
    initialFullName: profile?.full_name ?? '',
    initialLastName: profile?.last_name ?? '',
    initialUsername: profile?.username ?? '',
    initialCountryCode: profile?.country_code ?? undefined,
    initialCity,
    countries,
    initialLanguages: (profile?.languages ?? undefined) as LanguageValue[] | undefined,
    initialBio: profile?.bio ?? undefined,
    initialAbout: profile?.about ?? undefined,
    initialInterestIds,
    initialAvatarUrl: profile?.avatar_url ?? undefined,
    initialCompany: profile?.company ?? undefined,
    initialRole: profile?.role ?? undefined,
    initialIndustries,
    initialIndustryCustom: profile?.industry_custom ?? undefined,
  };
}

/** Matches the onboarding block's own TTL — a fresh batch is minted on every page load. */
const REEL_LIFE_SIGNED_URL_TTL_SECONDS = 60 * 60;

/**
 * Reel Life stores private-bucket object PATHS, not displayable values, so the editor needs
 * short-lived signed URLs for them. A failed signing run degrades to "no photos shown" rather than
 * a broken page — the paths themselves are untouched, so a reload retries.
 */
export async function loadReelLifeEditorPhotos(
  supabase: ServerSupabase,
  userId: string,
): Promise<{ path: string; url: string }[]> {
  const { data: mindsetterProfile } = await supabase
    .from('mindsetter_profiles')
    .select('reel_life')
    .eq('id', userId)
    .maybeSingle();

  const paths = (
    Array.isArray(mindsetterProfile?.reel_life) ? mindsetterProfile.reel_life : []
  ).filter((path): path is string => typeof path === 'string' && path.length > 0);
  if (paths.length === 0) return [];

  const { data: signedUrls, error } = await supabase.storage
    .from('reel-life')
    .createSignedUrls(paths, REEL_LIFE_SIGNED_URL_TTL_SECONDS);

  if (error) {
    console.error('[profile] reel-life signed URLs failed:', error);
    return [];
  }

  return paths
    .map((path, index) => ({ path, url: signedUrls[index]?.signedUrl ?? null }))
    .filter((photo): photo is { path: string; url: string } => Boolean(photo.url));
}
