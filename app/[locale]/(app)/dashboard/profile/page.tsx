import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Fragment } from 'react';

import { ProfileSectionCard } from '@/components/dashboard/ProfileSectionCard';
import { redirect } from '@/i18n/navigation';
import { pageTitle } from '@/i18n/page-metadata';
import { loadCabinetProfile } from '@/lib/profile/cabinet';
import { isReturnToProfile, withReturnToProfile } from '@/lib/profile/return-to-profile';
import { getSectionSummaryBuilder } from '@/lib/profile/section-summary';

type DashboardProfilePageProps = {
  params: Promise<{ locale: string }>;
  /** `?from=profile` — opened from the public profile's "Edit" (Release 4 П2). */
  searchParams: Promise<{ from?: string | string[] }>;
};

export async function generateMetadata({ params }: DashboardProfilePageProps) {
  const { locale } = await params;
  return pageTitle(locale, 'dashboard.profile');
}

/**
 * Cabinet → "My Profile": the list of editable sections (Figma `610:4227` Mindsetter, twelve
 * cards / `708:9070` Member, two cards). Each card links to its own editor route; nothing is
 * edited here.
 *
 * Per-section saving is the design's own rule ("each section is saved separately") and matches
 * what already exists server-side — the onboarding wizard's Server Actions are already one per
 * step, so the editors reuse them rather than introducing a single monolithic save.
 *
 * The section SET comes from `computeProfileCompleteness`, not from a list hardcoded here, so the
 * cards, the header's percentage, and the header's "Edit" target can never disagree about what
 * counts as a section or what order they're in.
 */
export default async function DashboardProfilePage({
  params,
  searchParams,
}: DashboardProfilePageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  // Came from the public profile's "Edit": every card keeps the marker, so the editor it opens
  // returns to the profile after saving (`useCabinetSaved`).
  const returnToProfile = isReturnToProfile((await searchParams).from);
  const t = await getTranslations('dashboard.profile');

  const cabinet = await loadCabinetProfile();
  if (!cabinet) {
    redirect({ href: '/login', locale });
    return null;
  }

  // Shared with the admin panel's section list (`getSectionSummaryBuilder`).
  const summaryFor = await getSectionSummaryBuilder(cabinet.summaries);

  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-wrap items-baseline gap-3">
        {/* `text-m` is this project's exact 22px token (`--text-m`, typography.css);
            `font-normal` guarantees weight 400 rather than relying on inheritance. */}
        {/* 24px on the mobile frame ("MOB/H2"), 22px (`text-m`) on desktop. */}
        <h2 className="font-display text-[24px] font-normal text-foreground lg:text-m">
          {t('title')}
        </h2>
        <p className="text-tiny text-muted-foreground">{t('subtitle')}</p>
      </div>

      <div className="flex flex-col gap-3">
        {cabinet.completeness.sections.map((section, index) => (
          <Fragment key={section.key}>
            {/* Group header above the Mindsetter-only cards (Release-1 C1) — sections[0]/[1]
                are always Hero/Social links (a Member's whole list), so index 2 is exactly
                where the eleven Mindsetter cards start for a Mindsetter account; a Member never
                reaches this branch at all since their `sections` array stops at index 1. */}
            {cabinet.accountType === 'mindsetter' && index === 2 ? (
              <div className="mt-2 flex flex-col gap-1 lg:mt-3">
                <h3 className="font-display text-lg font-normal text-foreground">
                  {t('mindsetterGroup.title')}
                </h3>
                <p className="text-tiny text-muted-foreground">{t('mindsetterGroup.subtitle')}</p>
              </div>
            ) : null}
            <ProfileSectionCard
              sectionKey={section.key}
              href={returnToProfile ? withReturnToProfile(section.href) : section.href}
              title={t(`sections.${section.key}.title`)}
              summary={summaryFor(section)}
            />
          </Fragment>
        ))}
      </div>
    </section>
  );
}
