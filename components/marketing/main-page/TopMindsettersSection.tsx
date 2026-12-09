import { getTranslations } from 'next-intl/server';

import { CheckCircleFillIcon } from '@/components/icons/check-circle-fill-icon';
import { GroupFillIcon } from '@/components/icons/main-page-icons';
import { LanguageBubbleIcon, LocationPinIcon } from '@/components/icons/profile-meta-icons';
import { CardSlider } from '@/components/profile/CardSlider';
import { resolveLanguageText, resolveLocationText } from '@/components/profile/MemberProfileView';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import { catalogHref } from '@/lib/catalog/params';
import { FOUNDER_USERNAME } from '@/lib/config/brand-links';
import { safeCardLink } from '@/lib/home-content/catalog';
import { loadHomeBlocks } from '@/lib/home-content/load';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';

import { GRADIENT_HEADING_CLASSNAME } from './gradient-heading';
import { SectionEyebrow } from './SectionEyebrow';

type CardContent = { name: string; title: string; location: string; languages: string };

/** "Find your mindsetter" and the illustrative cards: the catalog's Mindsetters tab. */
const MINDSETTERS_CATALOG_HREF = catalogHref('mindsetters');

const CARD_COLUMNS =
  'id, username, full_name, last_name, role, company, city, country, region_name, languages, account_type, avatar_url, verification_status';

type CardRow = {
  full_name: string | null;
  last_name: string | null;
  role: string | null;
  company: string | null;
  city: string | null;
  country: string | null;
  region_name: string | null;
  languages: string[] | null;
};

/**
 * The founder's card shows HER OWN profile data, live ("Mindsetis. Super final", 10.11.2026: «виведи
 * її дані які вона ввела під час онбордингу») — edit the profile and the card follows. Title is
 * role + the FIRST company only (the owner's call, same day): she lists three companies in one
 * field, and the card has room for "Founder, Mindsetis". Read with the request-scoped client, the
 * same public read `/mindsetters/[username]` does for anonymous visitors. `null` (profile gone, not
 * a Mindsetter, query failed) falls back to the dictionary copy, so the row never breaks.
 */
async function loadFounderCard(): Promise<CardContent | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('profiles')
    .select(CARD_COLUMNS)
    .eq('username', FOUNDER_USERNAME)
    .maybeSingle();
  if (error || !data || data.account_type !== 'mindsetter') return null;
  return toCardContent(data);
}

/** A profile row as a card: role + FIRST company, city/country, languages. */
function toCardContent(data: CardRow): CardContent | null {
  const name = [data.full_name, data.last_name].filter(Boolean).join(' ').trim();
  const firstCompany = data.company?.split(',')[0]?.trim();
  const title = [data.role?.trim(), firstCompany].filter(Boolean).join(', ');
  if (!name) return null;
  return {
    name,
    title,
    location:
      resolveLocationText({
        city: data.city,
        country: data.country,
        regionName: data.region_name,
      }) ?? '',
    languages: resolveLanguageText({ languages: data.languages }) ?? '',
  };
}

type ChosenCard = {
  id: string;
  username: string;
  photo: string | null;
  card: CardContent;
  verified: boolean;
};

/**
 * The Mindsetters an admin picked for this row (admin → Home page → Top Mindsetters, 14.11.2026),
 * in the admin's order. Only published pages of Mindsetter accounts make it — a hidden or blocked
 * profile drops out on its own (RLS hides blocked profiles and unpublished pages from visitors),
 * so the admin's list can never put a non-public person on the home page. A profile the team did
 * not approve for the catalog (`catalog_status = 'rejected'`, 09.12.2026) drops out the same way —
 * filtered here too so a staff viewer sees the same row as everyone else.
 */
async function loadChosenMindsetters(ids: string[]): Promise<ChosenCard[]> {
  if (ids.length === 0) return [];
  const supabase = await createClient();
  const [{ data: rows }, { data: pages }] = await Promise.all([
    // Blocked profiles are hidden by RLS for visitors; filtered here too so a staff viewer sees
    // the same row as everyone else.
    supabase
      .from('profiles')
      .select(CARD_COLUMNS)
      .in('id', ids)
      .eq('is_blocked', false)
      .neq('catalog_status', 'rejected'),
    supabase.from('mindsetter_profiles').select('id').in('id', ids).eq('is_public', true),
  ]);
  const published = new Set((pages ?? []).map((page) => page.id));
  const byId = new Map((rows ?? []).map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    if (!row || row.account_type !== 'mindsetter' || !published.has(id)) return [];
    const card = toCardContent(row);
    return card
      ? [
          {
            id,
            username: row.username,
            photo: row.avatar_url,
            card,
            verified: row.verification_status === 'verified',
          },
        ]
      : [];
  });
}

/* Portraits, in card order. The first is the founder; the other five are illustrative people
   whose names/roles the client wrote for them (10.11.2026, `topMindsetters.people`). The last two
   photos are shared with the Ambassadors section's own set. */
const PHOTOS = [
  '/images/main-page/mindsetter-1.jpg',
  '/images/main-page/mindsetter-2.jpg',
  '/images/main-page/mindsetter-3.jpg',
  '/images/main-page/mindsetter-4.jpg',
  '/images/main-page/ambassador-1.jpg',
  '/images/main-page/ambassador-2.jpg',
];

/**
 * "The people you'll actually talk to" (Top Mindsetters) — Figma `1187:5881` (heading) +
 * `1187:5892`/`5912`/`5932`/`5952` (the cards). Six cards: the founder's (her live profile data,
 * `loadFounderCard`, with `topMindsetters.sample` as the fallback copy) and five illustrative
 * people from `topMindsetters.people` — the client replaced Figma's "Anastasia Kondratska" ×4
 * placeholder with them on 10.11.2026 so the row stops reading as obviously drawn.
 *
 * Horizontal row reuses the existing `CardSlider` (native scroll-snap + prev/next arrows,
 * already used on the Mindsetter Profile page) rather than a new carousel implementation —
 * `scrollStep="item"` opts into the same "advance exactly one card per press at every width"
 * behavior `MindsetterProfileView.tsx` uses for Reviews/My WINS/My Way/My F*ckUp(s) (its own
 * uniform-card-row sections), rather than the two-sections-only default `'page'` proportional
 * scroll (Superpower(s)/REEL LIFE) — this section's cards are uniform width like the former
 * group, so the same per-card paging reads correctly here too.
 *
 * CARDS ("Mindsetis. Super final", 10.11.2026). The first card is the founder's and links to her
 * public page; the other five are illustrative people with no page of their own, so — like "Find
 * your mindsetter" — they lead to the catalog's Mindsetters tab (call of 13.11.2026: "Find your
 * mindsetter" must land on the Mindsetters list). Until the catalog existed (18.11.2026) both
 * opened the "Mindsetter Directory launches soon" popup instead.
 *
 * The "Verified" pill is sized by an explicit `h-6` (24px) rather than by its own padding:
 * Figma's own numbers for it don't close (`Frame 2` declares `padding: 6px 8px` AND a fixed
 * `height: 24px`, but 6 + the 19px line box + 6 = 31px), so the frame height is the value the
 * design actually renders and the vertical padding is vestigial. Horizontal padding stays the
 * declared 8px; `items-center` centers the 19px line inside the 24px box.
 */
export async function TopMindsettersSection() {
  const t = await getTranslations('home.main.topMindsetters');
  const founderFallback = t.raw('sample') as CardContent;
  const people = t.raw('people') as CardContent[];
  const edited = (await loadHomeBlocks()).topMindsetters;
  const chosenIds = edited?.mindsetterIds ?? [];
  // Admin → Home page → Top Mindsetters → "Card links" (19.11.2026): per built-in card.
  const cardLinks = edited?.cardLinks ?? [];
  const chosen = await loadChosenMindsetters(chosenIds);
  // The founder's live card is only needed for the built-in row — also when the admin's picks
  // have all stopped being public, so that row keeps her real data and link.
  const founder = chosen.length > 0 ? null : await loadFounderCard();
  const cards: CardContent[] = [founder ?? founderFallback, ...people];
  // The admin's picks replace the founder + illustrative cards; with none (or none of them
  // public any more) the row stays as it was.
  // A real person's card shows "Verified" only when they are; the built-in row keeps the badge
  // on every card, as designed.
  const items: {
    key: string;
    photo: string | null;
    card: CardContent;
    href: string | null;
    external: boolean;
    verified: boolean;
  }[] =
    chosen.length > 0
      ? chosen.map((person) => ({
          key: person.id,
          photo: person.photo,
          card: person.card,
          href: `/mindsetters/${person.username}`,
          external: false,
          verified: person.verified,
        }))
      : PHOTOS.flatMap((photo, index) => {
          const card = cards[index];
          if (!card) return [];
          // The admin's link wins (checked again here, not only at save); otherwise the founder's
          // card links to her page when her page is readable here, the others to the catalog.
          const custom = safeCardLink(cardLinks[index]);
          return [
            {
              key: photo,
              photo,
              card,
              href:
                custom?.href ??
                (index === 0 && founder ? `/mindsetters/${FOUNDER_USERNAME}` : null),
              external: custom?.external ?? false,
              verified: true,
            },
          ];
        });

  return (
    <section className="w-full py-16 md:py-20 lg:py-24">
      <div className="mx-auto flex max-w-[1440px] flex-col gap-6 px-4 sm:px-6 md:flex-row md:items-end md:justify-between lg:px-[70px]">
        <div className="flex flex-col gap-6 md:gap-8">
          <SectionEyebrow
            icon={<GroupFillIcon className="size-3 md:size-4" />}
            label={t('eyebrow')}
          />
          {/* Figma: mobile "The people you'll actually talk to" is 40px ("H2 (PC)" scaled down for
              this section specifically), not the shared 32px `text-l` token every OTHER Main Page
              section's mobile H2 uses — same one-off `text-[40px]` precedent already established
              by `ThreeWaysToStart.tsx` for the same reason (that section's own mobile H2 is also
              40px, not 32). */}
          {/* `pb-1 md:pb-2 -mb-1 md:-mb-2`: descender-crop fix, see `gradient-heading.ts`'s doc
              comment. Negative margin cancels the padding out of flow so the parent `gap-6
              md:gap-8` to the CTA button stays exactly as measured. */}
          <h2
            className={`font-display text-[40px] leading-[0.9] font-normal md:max-w-[750px] md:text-h2 pb-1 md:pb-2 -mb-1 md:-mb-2 ${GRADIENT_HEADING_CLASSNAME}`}
          >
            {t('title')}
          </h2>
        </div>
        {/* Figma: mobile "Primary" CTA spans the full 343px text column; desktop sizes to content
            and sits bottom-aligned next to the heading (`md:items-end` above). */}
        <Button asChild size="lg" className="w-full md:w-fit md:shrink-0">
          <Link href={MINDSETTERS_CATALOG_HREF}>{t('viewAllCta')}</Link>
        </Button>
      </div>

      {/* Figma gap from the heading block to the card row: 32px mobile (`2916 - 2884`), 50px
          desktop (`3681 - 3631`) — re-measured off the raw node `y`/`height` values, not a shared
          section-spacing token (this section's own value, not reused elsewhere). */}
      <div className="mt-8 md:mt-[50px] lg:mx-auto lg:max-w-[1440px] lg:px-[70px]">
        <CardSlider
          prevLabel={t('prevCta')}
          nextLabel={t('nextCta')}
          // Below `lg:` the track runs to the true screen edge — the section is `w-full` and only
          // its heading row is capped, so no break-out math (and no `vw`, which counts the
          // scrollbar and shifted MindsetisEvents by 7.5px) is needed. The page gutter comes back
          // as `scroll-padding` here plus a margin on the first/last card, NOT as spacer items:
          // spacers carry their own snap point a gutter away from the card grid, so one press
          // travelled a card-pitch-plus-a-gutter and parked middle cards flush against the edge
          // (`MindsetterProfileView.module.css` records the same switch on 2026-08-06). At `lg:`
          // the wrapper above takes the 1440px column and its 70px padding, and these all go to 0.
          trackClassName="scroll-pl-4 gap-4 sm:scroll-pl-6 md:gap-5 lg:scroll-pl-0"
          scrollStep="item"
        >
          {items.map(({ key, photo, card, href, external, verified }, index) => {
            const cardClassName = cn(
              'flex w-[275px] shrink-0 flex-col gap-3 rounded-2xl bg-card px-2 pt-2 pb-4 text-left md:w-[310px] md:gap-4',
              'cursor-pointer outline-none transition-colors hover:bg-[#222] focus-visible:ring-2 focus-visible:ring-ring',
              // The page gutter is a margin on the two edge cards (plus the track's own
              // `scroll-padding`), so every card keeps its own snap point — no spacer items
              // and no two-points-a-gap-apart ambiguity at the ends. Cancelled at `lg:`, where
              // the wrapper's padding supplies the gutter instead.
              'snap-start',
              index === 0 && 'ml-4 sm:ml-6 lg:ml-0',
              index === items.length - 1 && 'mr-4 sm:mr-6 lg:mr-0',
            );
            const body = (
              <>
                {/* `aspect-[3/4]` per the client's Release-1 list (H5) rather than a Figma node —
                    see the identical note in `AmbassadorsRegionCarousel`, which this section's
                    cards mirror. */}
                {photo ? (
                  // eslint-disable-next-line @next/next/no-img-element -- local asset or profile photo
                  <img src={photo} alt="" className="aspect-[3/4] w-full rounded-lg object-cover" />
                ) : (
                  <span
                    aria-hidden="true"
                    className="flex aspect-[3/4] w-full items-center justify-center rounded-lg bg-[#222] font-display text-[56px] text-white/30"
                  >
                    {card.name.charAt(0)}
                  </span>
                )}
                <span className="flex flex-col gap-2 pl-2 md:gap-4 md:px-4">
                  {verified ? (
                    <span className="inline-flex h-6 w-fit items-center gap-1 rounded-full border border-success px-2">
                      <CheckCircleFillIcon className="size-3 text-success" />
                      {/* Figma keeps the "Verified" label a flat 14px at BOTH breakpoints (unlike
                          the shared `text-tiny` token, which drops to 12px under 768px). */}
                      <span className="text-[14px] leading-[19px] text-success">
                        {t('verifiedBadge')}
                      </span>
                    </span>
                  ) : null}
                  <span className="flex flex-col gap-0.5 md:gap-0">
                    {/* Figma: mobile name is Manrope Bold 16/22; desktop switches to Cal Sans
                        22/29 ("M (PC)") — a real per-breakpoint change in the source file. */}
                    <span className="text-base leading-[22px] font-bold text-foreground md:font-display md:text-m md:leading-[29px] md:font-normal">
                      {card.name}
                    </span>
                    {/* Also a flat 14px at both breakpoints in Figma. */}
                    <span className="text-[14px] leading-[19px] text-muted-foreground">
                      {card.title}
                    </span>
                  </span>
                  <span className="flex items-center gap-3 text-tiny text-foreground">
                    {card.location ? (
                      <span className="inline-flex items-center gap-1">
                        <LocationPinIcon className="size-3.5 text-primary" />
                        {card.location}
                      </span>
                    ) : null}
                    {card.languages ? (
                      <span className="inline-flex items-center gap-1">
                        <LanguageBubbleIcon className="size-3.5 text-primary" />
                        {card.languages}
                      </span>
                    ) : null}
                  </span>
                </span>
              </>
            );
            // A real person's card links to their page (the founder's only when her page is
            // actually readable here); an illustrative one has no page, so it leads to the
            // catalog's Mindsetters tab instead of a 404 — unless the admin set its link.
            if (external && href) {
              return (
                <a
                  key={key}
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cardClassName}
                >
                  {body}
                </a>
              );
            }
            return (
              <Link key={key} href={href ?? MINDSETTERS_CATALOG_HREF} className={cardClassName}>
                {body}
              </Link>
            );
          })}
        </CardSlider>
      </div>
    </section>
  );
}
