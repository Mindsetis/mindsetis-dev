import type { SocialsJson } from '@/app/[locale]/(app)/member-profile/page';
import { HeroForm } from '@/components/dashboard/HeroForm';
import { SocialLinksForm } from '@/components/dashboard/SocialLinksForm';
import { FckupsForm } from '@/components/mindsetter-onboarding/FckupsForm';
import { HelpForm } from '@/components/mindsetter-onboarding/HelpForm';
import { MyWayForm } from '@/components/mindsetter-onboarding/MyWayForm';
import { NumbersForm } from '@/components/mindsetter-onboarding/NumbersForm';
import { PhilosophyForm } from '@/components/mindsetter-onboarding/PhilosophyForm';
import { PromoForm } from '@/components/mindsetter-onboarding/PromoForm';
import { ReelLifeForm } from '@/components/mindsetter-onboarding/ReelLifeForm';
import { RolesForm } from '@/components/mindsetter-onboarding/RolesForm';
import { SuperpowersForm } from '@/components/mindsetter-onboarding/SuperpowersForm';
import { VideoBlogForm } from '@/components/mindsetter-onboarding/VideoBlogForm';
import { WinsForm } from '@/components/mindsetter-onboarding/WinsForm';
import type { ProfileSectionKey } from '@/lib/profile/completeness';
import { getPromoThumbnailPreview } from '@/lib/profile/promo-thumbnail';
import { loadHeroEditorData, loadReelLifeEditorPhotos } from '@/lib/profile/section-editor-data';
import { createClient } from '@/lib/supabase/server';
import type {
  Expertise,
  Fckup,
  MyWayStage,
  NumberItem,
  Role,
  Superpower,
  Win,
} from '@/lib/validation/mindsetter';

/**
 * One cabinet section editor, prefilled with SOMEONE ELSE's data, for the admin panel.
 *
 * The forms are the member's own (`/dashboard/profile/*` renders the same components with the
 * same props); the page wraps this in `ProfileEditTargetProvider`, which makes each form send the
 * person's id with its saves. Reads go through the admin's session — RLS lets staff read every
 * profile, and the admin storage policies (migration 20261114170000) cover the signed URLs of
 * private Reel Life photos and the promo cover.
 */
export async function AdminProfileSectionEditor({
  sectionKey,
  userId,
  nextHref,
}: {
  sectionKey: ProfileSectionKey;
  userId: string;
  nextHref: string;
}) {
  const supabase = await createClient();

  if (sectionKey === 'hero') {
    const heroData = await loadHeroEditorData(supabase, userId);
    return <HeroForm {...heroData} nextHref={nextHref} />;
  }

  if (sectionKey === 'socialLinks') {
    const { data: profile } = await supabase
      .from('profiles')
      .select('socials')
      .eq('id', userId)
      .maybeSingle();
    return (
      <SocialLinksForm
        initialSocials={(profile?.socials ?? {}) as SocialsJson}
        nextHref={nextHref}
      />
    );
  }

  if (sectionKey === 'reelLife') {
    const initialPhotos = await loadReelLifeEditorPhotos(supabase, userId);
    return <ReelLifeForm initialPhotos={initialPhotos} nextHref={nextHref} editMode />;
  }

  const { data: m } = await supabase
    .from('mindsetter_profiles')
    .select(
      'roles, superpowers, help_with, promo_video, numbers, wins, my_way, fckups, philosophy, philosophy_author, video_blog',
    )
    .eq('id', userId)
    .maybeSingle();

  switch (sectionKey) {
    case 'roles':
      return (
        <RolesForm
          initialRoles={(m?.roles ?? undefined) as Role[] | undefined}
          nextHref={nextHref}
          editMode
        />
      );
    case 'superpowers':
      return (
        <SuperpowersForm
          initialSuperpowers={(m?.superpowers ?? undefined) as Superpower[] | undefined}
          nextHref={nextHref}
          editMode
        />
      );
    case 'helpWith':
      return (
        <HelpForm
          initialExpertise={(m?.help_with ?? undefined) as Expertise[] | undefined}
          nextHref={nextHref}
          editMode
        />
      );
    case 'promoVideo':
      return (
        <PromoForm
          initialPromoVideo={
            m?.promo_video as { youtube?: string | null; vimeo?: string | null } | null | undefined
          }
          initialThumbnail={await getPromoThumbnailPreview(supabase, userId, m?.promo_video)}
          nextHref={nextHref}
          editMode
        />
      );
    case 'numbers':
      return (
        <NumbersForm
          initialNumbers={(m?.numbers ?? undefined) as NumberItem[] | undefined}
          nextHref={nextHref}
          editMode
        />
      );
    case 'wins':
      return (
        <WinsForm
          initialWins={(m?.wins ?? undefined) as Win[] | undefined}
          nextHref={nextHref}
          editMode
        />
      );
    case 'myWay':
      return (
        <MyWayForm
          initialMyWay={(m?.my_way ?? undefined) as MyWayStage[] | undefined}
          nextHref={nextHref}
          editMode
        />
      );
    case 'fckups':
      return (
        <FckupsForm
          initialFckups={(m?.fckups ?? undefined) as Fckup[] | undefined}
          nextHref={nextHref}
          editMode
        />
      );
    case 'philosophy':
      return (
        <PhilosophyForm
          initialPhilosophy={m?.philosophy}
          initialPhilosophyAuthor={m?.philosophy_author}
          nextHref={nextHref}
          editMode
        />
      );
    case 'videoBlog':
      return (
        <VideoBlogForm
          initialVideoBlog={
            m?.video_blog as
              | { youtube?: string | null; vimeo?: string | null; allInterviews?: string | null }
              | null
              | undefined
          }
          nextHref={nextHref}
          editMode
        />
      );
    default:
      return null;
  }
}
