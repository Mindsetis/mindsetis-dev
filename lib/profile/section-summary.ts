import 'server-only';

import { getTranslations } from 'next-intl/server';

import { MIN_REEL_LIFE_PHOTOS_TO_DISPLAY } from '@/lib/validation/mindsetter';

import type { CabinetProfile, SectionSummary } from './cabinet';
import type { ProfileSection } from './completeness';

/**
 * Builds a section card's preview line — shared by the cabinet's section list and the admin
 * panel's list for someone else's profile, so both describe a section the same way.
 *
 * Hero and Social links show a STATIC field list (what the form actually contains) rather than a
 * data summary — that's what the Figma cards do, and it stays useful whether or not the section
 * is filled. Note the Figma copy for these two is stale: it advertises "cover" and "tagline",
 * neither of which exists in the form or is used anywhere in the app (verified 2026-08-10), so
 * the strings here list the real fields instead.
 */
export async function getSectionSummaryBuilder(
  summaries: CabinetProfile['summaries'],
): Promise<(section: ProfileSection) => string> {
  const t = await getTranslations('dashboard.profile');
  // Reel Life's empty card reuses the hint the EDITOR shows under its own upload field, rather
  // than a second sentence of its own (2026-08-11) — same copy, one key, so the two can't drift.
  const tReelLife = await getTranslations('mindsetterOnboarding.blocks.reelLife');

  return (section) => {
    if (section.key === 'hero' || section.key === 'socialLinks') {
      return t(`sections.${section.key}.hint`);
    }

    if (!section.filled) {
      const empty =
        section.key === 'reelLife'
          ? tReelLife('recommendedHint', { count: MIN_REEL_LIFE_PHOTOS_TO_DISPLAY })
          : t(`sections.${section.key}.empty`);
      return section.optional ? t('optionalPrefix', { text: empty }) : empty;
    }

    const summary: SectionSummary = summaries[section.key] ?? { count: 0, names: [] };
    const filled = t(`sections.${section.key}.filled`, { count: summary.count });
    // The quote is drawn inside Reel Life, which appears only from this many photos on.
    if (
      section.key === 'philosophy' &&
      (summaries.reelLife?.count ?? 0) < MIN_REEL_LIFE_PHOTOS_TO_DISPLAY
    ) {
      return `${filled} · ${t('sections.philosophy.needsReelLife', { min: MIN_REEL_LIFE_PHOTOS_TO_DISPLAY })}`;
    }
    // Up to three example labels, matching the Figma cards ("… · Founder, Entrepreneur, Speaker").
    // Sections whose items have no short label contribute none and show the count alone.
    return summary.names.length > 0
      ? `${filled} · ${summary.names.slice(0, 3).join(', ')}`
      : filled;
  };
}
