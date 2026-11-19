/**
 * Admin profile editing (14.11.2026): the admin panel opens the cabinet's own section editors for
 * someone else, at `/admin/users/{id}/edit/{section}`. The section slugs are the cabinet's
 * (`lib/profile/completeness.ts` builds `/dashboard/profile/{slug}`), so the section list, the
 * order and "Save & Next" stay identical — only the base path differs.
 */
import type { ProfileSectionKey } from '@/lib/profile/completeness';

const CABINET_SECTIONS_BASE = '/dashboard/profile';

/** Which section each column edited by a section form belongs to (`user.profile_edit` log rows
 * store column names; the log shows the section names instead). */
const COLUMN_SECTION: Record<string, ProfileSectionKey> = {
  socials: 'socialLinks',
  roles: 'roles',
  superpowers: 'superpowers',
  help_with: 'helpWith',
  promo_video: 'promoVideo',
  reel_life: 'reelLife',
  numbers: 'numbers',
  wins: 'wins',
  my_way: 'myWay',
  fckups: 'fckups',
  philosophy: 'philosophy',
  philosophy_author: 'philosophy',
  video_blog: 'videoBlog',
};

/** The sections a `user.profile_edit` row touched, in first-seen order. Any other `profiles`
 * column (names, city, photo, bio, company…) is part of Hero. */
export function sectionsOfEditedColumns(columns: unknown): ProfileSectionKey[] {
  if (!Array.isArray(columns)) return [];
  const sections = columns
    .filter((column): column is string => typeof column === 'string')
    .map((column) => COLUMN_SECTION[column] ?? 'hero');
  return [...new Set(sections)];
}

/** The admin twin of a cabinet section href; no href = the admin's section list for that user. */
export function adminProfileEditHref(userId: string, cabinetHref = CABINET_SECTIONS_BASE): string {
  const base = `/admin/users/${userId}/edit`;
  return cabinetHref.startsWith(CABINET_SECTIONS_BASE)
    ? base + cabinetHref.slice(CABINET_SECTIONS_BASE.length)
    : base;
}

/** The section slug of a cabinet section href (`/dashboard/profile/reel-life` → `reel-life`). */
export function sectionSlug(cabinetHref: string): string {
  return cabinetHref.slice(CABINET_SECTIONS_BASE.length).replace(/^\//, '');
}
