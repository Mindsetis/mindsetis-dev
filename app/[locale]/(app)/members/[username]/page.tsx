import { notFound, redirect } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { cache } from 'react';

import { MemberProfileView } from '@/components/profile/MemberProfileView';
import { UpgradeProfileWidget } from '@/components/profile/UpgradeProfileWidget';
import { localePath } from '@/i18n/routing';
import { getSessionContext, getStaffRole } from '@/lib/auth/guards';
import { siteUrl } from '@/lib/auth/site-url';
import { resolveIndustryLabels } from '@/lib/profile/industry-labels';
import { createClient } from '@/lib/supabase/server';

type PublicProfilePageProps = {
  params: Promise<{ locale: string; username: string }>;
};

// Forces per-request dynamic rendering — this route is already effectively dynamic (reads
// cookies via the Supabase server client, live per-username DB lookup), so this is just an
// explicit marker, not a fix on its own (see `getProfileByUsername` below for the actual
// notFound()-status fix).
export const dynamic = 'force-dynamic';

/**
 * Fetches the target profile once per request (`react/cache`-memoized), shared between
 * `generateMetadata` and the page component so the existence check only runs a single DB
 * query. Explicit column allow-list, never `select('*')` — `is_blocked` is selected only to
 * power the `.eq` filter, stripped before the row is handed to the caller. `id` and
 * `account_type` are selected for the owner check / Mindsetter redirect below and are likewise
 * stripped before the row reaches `MemberProfileView` (they're not part of `MemberProfile`).
 *
 * INDUSTRY ("Правки 3.0" П9 — reverses Release-1 E5, which removed it from public profiles):
 * `industries`, `industry_custom` and `industry_custom_status` ARE selected now, but only to be
 * collapsed right here into `industryLabels` by `resolveIndustryLabels` — which shows the
 * free-text `industry_custom` ONLY when staff moderation marked it `'approved'`. The three raw
 * columns are destructured OUT of the row, so an unapproved (pending/rejected) custom value
 * never leaves this function: it can't reach `MemberProfileView`, let alone the client. Keep it
 * that way — don't spread the raw row into props.
 */
const getProfileByUsername = cache(async (username: string, locale: string) => {
  const supabase = await createClient();
  const { data: profile } = await supabase
    .from('profiles')
    .select(
      'id, account_type, username, full_name, last_name, avatar_url, bio, about, role, company, country, city, region_name, languages, interests, socials, verification_status, industries, industry_custom, industry_custom_status, is_blocked, page_hidden, catalog_status',
    )
    .eq('username', username)
    .eq('is_blocked', false)
    .maybeSingle();

  if (!profile) return null;
  const {
    is_blocked: _isBlocked,
    page_hidden: hiddenByTeam,
    catalog_status: catalogStatus,
    industries,
    industry_custom: industryCustom,
    industry_custom_status: industryCustomStatus,
    ...renderedProfile
  } = profile;
  const tCatalog = await getTranslations({ locale, namespace: 'catalog' });
  return {
    ...renderedProfile,
    // A profile the team did not approve for the catalog (09.12.2026) is hidden like a page the
    // team hid: owner and staff only.
    pageHidden: hiddenByTeam || catalogStatus === 'rejected',
    industryLabels: resolveIndustryLabels(
      { industries, industryCustom, industryCustomStatus },
      tCatalog,
    ),
  };
});

/**
 * What a GUEST gets at `/members/{username}` (owner's decision 19.11.2026: Member pages are open
 * without sign-in). Guests can't read Member rows directly (`profiles_read`), so the page comes
 * from `public_member_page` — a database function that returns only the fields rendered here,
 * and only for a publicly visible Member (same rule as the catalog's Members tab: not blocked,
 * not hidden by the team, confirmed email, name, photo). A published Mindsetter's row IS
 * readable by guests, which is how a Mindsetter's username is told apart and redirected.
 */
const getGuestTarget = cache(async (username: string, locale: string) => {
  const supabase = await createClient();
  const { data: rows } = await supabase.rpc('public_member_page', { p_username: username });
  const row = rows?.[0];
  if (row) {
    const {
      industries,
      industry_custom: industryCustom,
      industry_custom_status: industryCustomStatus,
      ...renderedProfile
    } = row;
    const tCatalog = await getTranslations({ locale, namespace: 'catalog' });
    return {
      kind: 'member' as const,
      profile: {
        ...renderedProfile,
        industryLabels: resolveIndustryLabels(
          { industries, industryCustom, industryCustomStatus },
          tCatalog,
        ),
      },
    };
  }
  const { data: mindsetter } = await supabase
    .from('profiles')
    .select('username, full_name, last_name')
    .eq('username', username)
    .eq('account_type', 'mindsetter')
    .maybeSingle();
  return mindsetter ? { kind: 'mindsetter' as const, profile: mindsetter } : null;
});

function displayTitle(
  profile: { full_name: string | null; last_name: string | null },
  username: string,
) {
  return [profile.full_name, profile.last_name].filter(Boolean).join(' ') || `@${username}`;
}

/**
 * "Is this Mindsetter's own page actually reachable for THIS viewer?" — mirrors
 * `loadMindsetterProfile`'s gate in `/mindsetters/[username]` exactly (public+not-blocked, OR
 * owner, OR staff). Used only to decide whether the redirect below would land on a real page or
 * on that route's `notFound()`; `is_blocked` is already excluded by `getProfileByUsername`'s
 * filter, so only `is_public` has to be read here.
 */
async function isMindsetterPageVisible(
  profileId: string,
  viewerId: string,
  isOwner: boolean,
): Promise<boolean> {
  if (isOwner) return true;
  if (await getStaffRole(viewerId)) return true;

  const supabase = await createClient();
  const { data } = await supabase
    .from('mindsetter_profiles')
    .select('is_public')
    .eq('id', profileId)
    .maybeSingle();

  return data?.is_public === true;
}

/**
 * KNOWN LIMITATION (stage 1.6, confirmed live, not fixed by this function alone): the
 * not-found UI for a nonexistent username renders correctly, but the HTTP response status
 * stays 200 instead of 404. Root cause, empirically confirmed by temporarily removing
 * `app/[locale]/loading.tsx` and re-testing (status flips to a correct 404 with it absent):
 * that ambient loading boundary wraps every route under `[locale]`, and Next.js flushes its
 * 200 shell before this async page's `notFound()` can influence the response status —
 * `generateMetadata` running the same check earlier does NOT prevent this in Next 15.5.20,
 * despite resolving before the page component. Removing/restructuring the app-wide
 * `loading.tsx` would fix this cleanly but is out of scope for this stage (broad blast
 * radius across every other route's loading UX) — tracked as a ROADMAP follow-up. Kept as a
 * `generateMetadata` export anyway (rather than reverted) since it's harmless, correctly
 * short-circuits `<head>` work for a 404 page, and will fully resolve the status-code issue
 * for free once the loading.tsx architecture is revisited.
 */
export async function generateMetadata({ params }: PublicProfilePageProps) {
  const { locale, username } = await params;
  const session = await getSessionContext();
  if (!session?.profile) {
    const target = await getGuestTarget(username, locale);
    if (!target) notFound();
    return { title: displayTitle(target.profile, username) };
  }
  const profile = await getProfileByUsername(username, locale);
  // A page the viewer can't see must not leak the person's name into the tab title either.
  if (!profile || !(await isVisibleToViewer(profile, session.user.id))) notFound();
  return { title: displayTitle(profile, username) };
}

/**
 * Whether a signed-in viewer may see this person here: a Mindsetter when their own page is
 * reachable for the viewer (the page then redirects there), a Member unless the team hid the page
 * (`page_hidden`) or rejected it in the catalog review — the owner and staff always.
 */
async function isVisibleToViewer(
  profile: { id: string; account_type: string; pageHidden: boolean },
  viewerId: string,
): Promise<boolean> {
  const isOwner = viewerId === profile.id;
  if (profile.account_type === 'mindsetter') {
    return isMindsetterPageVisible(profile.id, viewerId, isOwner);
  }
  return !profile.pageHidden || isOwner || Boolean(await getStaffRole(viewerId));
}

/**
 * "Member Profile" view (Figma `383:4667`) — how others see a member's profile by username.
 * OPEN TO GUESTS since 19.11.2026 (owner's decision; before that `/members` was sign-in only):
 * a guest gets a publicly visible Member through `getGuestTarget` (the `public_member_page`
 * database function — page fields only, the catalog's visibility rule). A signed-in viewer reads
 * the row directly as before: any non-blocked Member (`is_blocked = false` filtered here and by
 * `profiles_read`) unless the team hid the page (`profiles.page_hidden` → owner and staff only).
 *
 * ONE PROFILE PAGE PER ACCOUNT (2026-08-10 product decision, "variant A"): a Mindsetter is an
 * upgraded Member, not a second parallel identity, so this route no longer renders anyone whose
 * `account_type` is `'mindsetter'` — it redirects to `/mindsetters/{username}`, the single
 * canonical page for that account. Previously the two routes were asymmetric (that route already
 * refused to render Members, this one happily rendered Mindsetters), so one person had two
 * profile pages showing overlapping `profiles` data.
 *
 * The redirect happens when that page is reachable for this viewer (`isMindsetterPageVisible`:
 * published, or the owner, or staff). An unpublished Mindsetter used to fall back to this Member
 * view for other signed-in viewers; since 19.11.2026 they get a 404 instead — with automatic
 * publication at promotion (06.11.2026, `MINDSETTER_AUTO_PUBLISH`) an unpublished page is one the
 * team hid, and "Hide page" now means nobody but the owner and the team sees the person.
 *
 * Self-view: there is no separate "my profile" route anymore (the old `/dashboard/profile` was
 * removed in the same pass) — the owner viewing their own username lands here like anyone else.
 * This used to also render a `variant="preview"` top bar ("Public view / Edit Profile / Share
 * Profile") for that case, the same way `/mindsetters/[username]` resolved `preview` vs `public`
 * from the viewer — Release-1 G1 (2026-09-20) removed that bar entirely (client's explicit ask),
 * and with it the `variant` prop `MemberProfileView` used to take. Edit access for the owner
 * still exists via the account menu's "Edit Profile" entry.
 *
 * "Правки 3.0" П11 reverses the Release-1 G3 "no Share on Member profiles" rule for the owner
 * only: the page resolves `isOwner` (+ the absolute `shareUrl`) and the view swaps its "Invite to
 * event" slot for a working `ShareProfileButton` on the viewer's own profile. Everyone else still
 * sees "Invite to event".
 */
export default async function PublicProfilePage({ params }: PublicProfilePageProps) {
  const { locale, username } = await params;
  setRequestLocale(locale);

  const t = await getTranslations('profile');
  const labels = {
    industry: t('industry'),
    verified: t('verified'),
    inviteToEvent: t('inviteToEvent'),
    aboutEyebrow: t('aboutEyebrow'),
    beyondBusinessEyebrow: t('beyondBusinessEyebrow'),
    beyondBusinessHeading: t('beyondBusinessHeading'),
    website: t('website'),
    shareLabel: t('share.label'),
    shareLinkCopied: t('share.linkCopied'),
    shareCopyFailed: t('share.copyFailed'),
  };

  const session = await getSessionContext();
  if (!session?.profile) {
    // Guest (19.11.2026): a public Member's page, or the Mindsetter's own page for a Mindsetter.
    const target = await getGuestTarget(username, locale);
    if (!target) notFound();
    if (target.kind === 'mindsetter') redirect(localePath(locale, `/mindsetters/${username}`));
    const guestProfile = target.profile;
    return (
      <MemberProfileView
        profile={{ ...guestProfile, regionName: guestProfile.region_name }}
        isOwner={false}
        shareUrl={null}
        labels={labels}
      />
    );
  }

  // Already resolved (and notFound()-ed, if missing) by `generateMetadata` above — `cache()`
  // means this is a no-op re-read, not a second query.
  const profile = await getProfileByUsername(username, locale);
  if (!profile) {
    notFound();
  }

  const isOwner = session.user.id === profile.id;

  // A Mindsetter's page the team hid, or a Member page the team hid (admin "Hide page"): nobody
  // but the owner and the team sees this person (19.11.2026), so there is no Member view to fall
  // back to any more.
  if (!(await isVisibleToViewer(profile, session.user.id))) notFound();
  if (profile.account_type === 'mindsetter') {
    // A Mindsetter's one page is `/mindsetters/…`. `redirect()` throws — nothing below runs.
    // Locale-prefixed by hand (this is `next/navigation`'s redirect, not the next-intl one).
    redirect(localePath(locale, `/mindsetters/${username}`));
  }

  // `id`/`account_type`/`pageHidden` were only needed for the checks above — `MemberProfile`
  // doesn't declare them, so they're dropped rather than spread into the component's props.
  const {
    id: _id,
    account_type: _accountType,
    pageHidden: _pageHidden,
    ...renderedProfile
  } = profile;

  // "Правки 3.0" П11: canonical absolute public URL for the owner's Share control — built
  // server-side (same as `mindsetters/[username]/page.tsx`), and only for the owner so a
  // misconfigured `NEXT_PUBLIC_SITE_URL` can't break everyone else's view of a profile.
  const shareUrl = isOwner ? siteUrl(localePath(locale, `/members/${username}`)) : null;

  return (
    <>
      <MemberProfileView
        // `region_name` (snake_case, straight from Postgres) is remapped to the component's
        // camelCase `regionName`; everything else already matches column-for-column.
        profile={{ ...renderedProfile, regionName: profile.region_name }}
        isOwner={isOwner}
        shareUrl={shareUrl}
        labels={labels}
      />
      {/* Release-1 C8 — owner-only, Member-only. `profile.account_type` is read straight off the
          fetched row rather than through `renderedProfile` (which already had it stripped above)
          — checked here defensively alongside `isOwner`, even though by this point in the
          function `isOwner && account_type === 'mindsetter'` is already unreachable (that
          combination always redirects above, since `isMindsetterPageVisible` returns `true`
          unconditionally for the owner). */}
      {isOwner && profile.account_type === 'member' && <UpgradeProfileWidget userId={profile.id} />}
    </>
  );
}
