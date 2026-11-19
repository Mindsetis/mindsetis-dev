import { getTranslations, setRequestLocale } from 'next-intl/server';

import { HeroForm } from '@/components/dashboard/HeroForm';
import { SectionEditorShell } from '@/components/dashboard/SectionEditorShell';
import { redirect } from '@/i18n/navigation';
import { pageTitle } from '@/i18n/page-metadata';
import { loadCabinetProfile } from '@/lib/profile/cabinet';
import { nextSectionHref } from '@/lib/profile/completeness';
import { loadHeroEditorData } from '@/lib/profile/section-editor-data';
import { createClient } from '@/lib/supabase/server';

type SectionPageProps = {
  params: Promise<{ locale: string }>;
};

export async function generateMetadata({ params }: SectionPageProps) {
  const { locale } = await params;
  return pageTitle(locale, 'dashboard.profile.sections.hero');
}

/**
 * Cabinet → My Profile → "Hero" section editor (Figma `613:4445`). Available to Members and
 * Mindsetters alike — it edits the shared `profiles` columns both account types have.
 *
 * Prefill mirrors `/member-profile`'s: the saved city is rebuilt from the profile's own
 * denormalized snapshot + codes so the picker shows it immediately instead of blanking until the
 * user searches again, and unknown interest slugs (a tag removed from the catalog after this
 * profile saved it) are dropped so they can't block resubmission from a chip that isn't rendered.
 */
export default async function DashboardHeroSectionPage({ params }: SectionPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('dashboard.profile.sections.hero');

  const cabinet = await loadCabinetProfile();
  if (!cabinet) {
    redirect({ href: '/login', locale });
    return null;
  }

  // Prefill is shared with the admin panel's Hero editor (`loadHeroEditorData`).
  const heroData = await loadHeroEditorData(await createClient(), cabinet.userId);

  return (
    <SectionEditorShell sectionKey="hero" title={t('title')} description={t('editorHint')}>
      <HeroForm {...heroData} nextHref={nextSectionHref(cabinet.completeness.sections, 'hero')} />
    </SectionEditorShell>
  );
}
