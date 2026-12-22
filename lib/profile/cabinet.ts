import 'server-only';

import { cache } from 'react';

import { getSessionContext } from '@/lib/auth/guards';
import { createClient } from '@/lib/supabase/server';
import type { Json } from '@/lib/supabase/types.gen';

import {
  computeProfileCompleteness,
  type ProfileCompleteness,
  type ProfileSectionKey,
} from './completeness';

/**
 * Loads everything the cabinet shell needs about the signed-in caller, once per request.
 *
 * `react/cache` memoizes it so the `/dashboard` layout (which renders the header + sidebar) and
 * the page inside it (which renders the section cards) share a single pair of queries instead of
 * each running their own — the same pattern `/members/[username]` uses to share one lookup between
 * `generateMetadata` and the page body.
 *
 * Returns `null` when the caller has no session or no profile row; every caller treats that as
 * "redirect to /login" rather than rendering an empty cabinet.
 */
/**
 * Per-section preview data for the section cards ("3 added · Founder, Entrepreneur, Speaker").
 * `names` is empty for sections whose items have no natural short label (Reel Life photos,
 * F*ckUp stories) — the card then shows the count alone.
 */
export type SectionSummary = { count: number; names: string[] };

export type CabinetProfile = {
  userId: string;
  accountType: 'member' | 'mindsetter';
  username: string;
  fullName: string | null;
  lastName: string | null;
  avatarUrl: string | null;
  isVerified: boolean;
  /** The team blocked this account: read-only cabinet with an explanation at the top. */
  isBlocked: boolean;
  /** Release-1 F4 — staff-only waiver of the "photo required" rule; see
   * `supabase/migrations/20260920101855_profiles_photo_requirement_waiver.sql`. Drives the
   * cabinet's persistent no-photo reminder banner (hidden once `avatarUrl` or this is set). */
  photoRequirementWaived: boolean;
  /** `mindsetter_profiles.onboarding_step`, or `null` when the caller never started the Mindsetter
   * wizard (no row). A Member who started it gets "Continue Registration" instead of "Upgrade
   * Now" in the status banner (Release-2 П5), and the step lets that button link straight to the
   * next unsaved screen (`mindsetterResumePath`) instead of through `/mindsetter-onboarding`. */
  mindsetterOnboardingStep: number | null;
  completeness: ProfileCompleteness;
  /** Keyed by `ProfileSectionKey`; missing keys mean "nothing to summarize" (Hero/Social links,
   * whose cards show a static field list instead — see `ProfileSectionCard`). */
  summaries: Partial<Record<ProfileSectionKey, SectionSummary>>;
};

/**
 * Guard for the Mindsetter-only section editors (`/dashboard/profile/roles` and friends): returns
 * the cabinet context, or `null` when the caller isn't a Mindsetter — every call site turns that
 * into `notFound()`, so a Member poking at those URLs sees the same thing as a nonexistent route
 * rather than an empty form that could never save.
 *
 * This gates VISIBILITY of an editor, not a capability, so `account_type` alone is the right test
 * here — it does not violate the "never gate a right on `account_type` alone" invariant in
 * `lib/auth/permissions.ts`: the underlying writes are still owner-scoped by
 * `mindsetter_profiles_*_own` RLS (`auth.uid() = id`), which is what actually protects the data.
 */
export async function requireMindsetterCabinet(): Promise<CabinetProfile | null> {
  const cabinet = await loadCabinetProfile();
  if (!cabinet || cabinet.accountType !== 'mindsetter') return null;
  return cabinet;
}

/** Reads `title`-bearing jsonb array items (roles, superpowers, help_with) into a name list. */
function summarizeTitled(value: Json | null, titleKey = 'title'): SectionSummary {
  if (!Array.isArray(value)) return { count: 0, names: [] };
  const names = value
    .map((item) =>
      item && typeof item === 'object' && !Array.isArray(item)
        ? (item as Record<string, unknown>)[titleKey]
        : null,
    )
    .filter((name): name is string => typeof name === 'string' && name.trim().length > 0)
    .map((name) => name.trim());
  return { count: value.length, names };
}

/** Counts array items without pulling any labels out (photos, stories, milestones). */
function summarizeCount(value: Json | null): SectionSummary {
  return { count: Array.isArray(value) ? value.length : 0, names: [] };
}

export const loadCabinetProfile = cache(async (): Promise<CabinetProfile | null> => {
  const session = await getSessionContext();
  if (!session?.profile) return null;

  return loadProfileOverview({
    userId: session.user.id,
    accountType: session.profile.account_type,
    isVerified: session.profile.verification_status === 'verified',
  });
});

/**
 * The cabinet's view of ONE profile — section list, completeness, summaries — for any user id the
 * caller's session may read. The cabinet calls it (via `loadCabinetProfile`) for the signed-in
 * member; the admin panel calls it for the person whose profile an admin is editing (RLS lets
 * staff read every profile), so both show the same sections in the same order.
 */
export async function loadProfileOverview({
  userId,
  accountType,
  isVerified,
}: {
  userId: string;
  accountType: 'member' | 'mindsetter';
  isVerified: boolean;
}): Promise<CabinetProfile | null> {
  const supabase = await createClient();

  // Explicit column allow-lists, never `select('*')`. `mindsetter_profiles` simply has no row for
  // a Member — `maybeSingle()` returns null, and every Mindsetter-only section then scores as
  // unfilled, which is correct (a Member's section set doesn't include them anyway).
  const [{ data: profile }, { data: mindsetterProfile }] = await Promise.all([
    supabase
      .from('profiles')
      .select(
        'full_name, last_name, username, avatar_url, country_code, city_geoname_id, languages, bio, company, role, industries, industry_custom, socials, photo_requirement_waived, is_blocked',
      )
      .eq('id', userId)
      .maybeSingle(),
    supabase
      .from('mindsetter_profiles')
      .select(
        'onboarding_step, roles, superpowers, help_with, promo_video, numbers, reel_life, wins, my_way, fckups, philosophy, video_blog',
      )
      .eq('id', userId)
      .maybeSingle(),
  ]);

  if (!profile) return null;

  const completeness = computeProfileCompleteness(
    accountType,
    {
      fullName: profile.full_name,
      lastName: profile.last_name,
      username: profile.username,
      avatarUrl: profile.avatar_url,
      countryCode: profile.country_code,
      cityGeonameId: profile.city_geoname_id,
      languages: profile.languages,
      bio: profile.bio,
      company: profile.company,
      role: profile.role,
      industries: profile.industries,
      industryCustom: profile.industry_custom,
      socials: profile.socials,
    },
    accountType === 'mindsetter'
      ? {
          roles: mindsetterProfile?.roles ?? null,
          superpowers: mindsetterProfile?.superpowers ?? null,
          helpWith: mindsetterProfile?.help_with ?? null,
          promoVideo: mindsetterProfile?.promo_video ?? null,
          numbers: mindsetterProfile?.numbers ?? null,
          reelLife: mindsetterProfile?.reel_life ?? null,
          wins: mindsetterProfile?.wins ?? null,
          myWay: mindsetterProfile?.my_way ?? null,
          fckups: mindsetterProfile?.fckups ?? null,
          philosophy: mindsetterProfile?.philosophy ?? null,
          videoBlog: mindsetterProfile?.video_blog ?? null,
        }
      : null,
  );

  const summaries: Partial<Record<ProfileSectionKey, SectionSummary>> =
    accountType === 'mindsetter'
      ? {
          roles: summarizeTitled(mindsetterProfile?.roles ?? null),
          superpowers: summarizeTitled(mindsetterProfile?.superpowers ?? null),
          helpWith: summarizeTitled(mindsetterProfile?.help_with ?? null),
          reelLife: summarizeCount(mindsetterProfile?.reel_life ?? null),
          numbers: summarizeTitled(mindsetterProfile?.numbers ?? null, 'label'),
          wins: summarizeTitled(mindsetterProfile?.wins ?? null, 'win'),
          myWay: summarizeTitled(mindsetterProfile?.my_way ?? null, 'project'),
          fckups: summarizeCount(mindsetterProfile?.fckups ?? null),
        }
      : {};

  return {
    userId,
    accountType,
    username: profile.username,
    fullName: profile.full_name,
    lastName: profile.last_name,
    avatarUrl: profile.avatar_url,
    isVerified,
    isBlocked: profile.is_blocked,
    photoRequirementWaived: profile.photo_requirement_waived,
    mindsetterOnboardingStep: mindsetterProfile ? (mindsetterProfile.onboarding_step ?? 0) : null,
    completeness,
    summaries,
  };
}
