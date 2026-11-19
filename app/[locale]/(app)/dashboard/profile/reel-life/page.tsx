import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { SectionEditorShell } from '@/components/dashboard/SectionEditorShell';
import { ReelLifeForm } from '@/components/mindsetter-onboarding/ReelLifeForm';
import { pageTitle } from '@/i18n/page-metadata';
import { requireMindsetterCabinet } from '@/lib/profile/cabinet';
import { nextSectionHref } from '@/lib/profile/completeness';
import { loadReelLifeEditorPhotos } from '@/lib/profile/section-editor-data';
import { createClient } from '@/lib/supabase/server';
import { MAX_REEL_LIFE_PHOTOS, MIN_REEL_LIFE_PHOTOS_TO_DISPLAY } from '@/lib/validation/mindsetter';

type SectionPageProps = {
  params: Promise<{ locale: string }>;
};

export async function generateMetadata({ params }: SectionPageProps) {
  const { locale } = await params;
  return pageTitle(locale, 'dashboard.profile.sections.reelLife');
}

/**
 * Cabinet → My Profile → "Reel Life" section editor. Unlike the other sections this one has to
 * resolve Storage paths to short-lived signed URLs before rendering, since `reel_life` holds
 * private-bucket object paths rather than displayable values — same read the onboarding block
 * page does, through the ordinary request-scoped client (the `reel-life` bucket's policies already
 * grant the OWNER access to their own folder, and the owner is exactly who this page serves).
 *
 * Mindsetter-only: `requireMindsetterCabinet()` → `notFound()` for a Member.
 */
export default async function DashboardReelLifeSectionPage({ params }: SectionPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('dashboard.profile.sections.reelLife');

  const cabinet = await requireMindsetterCabinet();
  if (!cabinet) notFound();

  // Signed URLs for the private `reel-life` paths — shared with the admin panel's editor.
  const initialPhotos = await loadReelLifeEditorPhotos(await createClient(), cabinet.userId);

  return (
    <SectionEditorShell
      sectionKey="reelLife"
      title={t('title')}
      description={t('editorHint', {
        min: MIN_REEL_LIFE_PHOTOS_TO_DISPLAY,
        max: MAX_REEL_LIFE_PHOTOS,
      })}
    >
      <ReelLifeForm
        initialPhotos={initialPhotos}
        nextHref={nextSectionHref(cabinet.completeness.sections, 'reelLife')}
        editMode
      />
    </SectionEditorShell>
  );
}
