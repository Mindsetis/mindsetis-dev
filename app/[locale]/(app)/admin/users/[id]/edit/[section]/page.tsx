import { ArrowLeft } from 'lucide-react';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { z } from 'zod';

import { AdminEditHeader } from '@/components/admin/AdminEditHeader';
import { AdminProfileSectionEditor } from '@/components/admin/AdminProfileSectionEditor';
import { ADMIN_PANEL } from '@/components/admin/ui';
import { GuardedLink } from '@/components/dashboard/GuardedLink';
import { ProfileEditTargetProvider } from '@/components/dashboard/profile-edit-target';
import { SECTION_ICONS } from '@/components/icons/profile-section-icons';
import { requireAdminPermission } from '@/lib/admin/access';
import { adminProfileEditHref, sectionSlug } from '@/lib/admin/profile-edit';
import { getAdminUser } from '@/lib/admin/queries';
import { loadProfileOverview } from '@/lib/profile/cabinet';
import { nextSectionHref } from '@/lib/profile/completeness';
import { cn } from '@/lib/utils';
import { MAX_REEL_LIFE_PHOTOS, MIN_REEL_LIFE_PHOTOS_TO_DISPLAY } from '@/lib/validation/mindsetter';

type AdminEditSectionPageProps = {
  params: Promise<{ locale: string; id: string; section: string }>;
};

/**
 * Admin → user → "Edit profile" → one section. The member's own editor (same form, same
 * validation, same "Save & Next" order), wrapped in `ProfileEditTargetProvider` so it saves to
 * THIS person: the server accepts the target id from an admin only (`lib/profile/edit-subject.ts`)
 * and the database logs the edit. A section the person's account type doesn't have (a Member's
 * Mindsetter sections) is a 404, exactly like in their own cabinet.
 */
export default async function AdminEditSectionPage({ params }: AdminEditSectionPageProps) {
  const { locale, id, section: slug } = await params;
  setRequestLocale(locale);
  if (!z.string().uuid().safeParse(id).success) notFound();
  // Editing someone's profile is for admin and manager (`users.manage`), not moderators.
  await requireAdminPermission('users.manage');

  const user = await getAdminUser(id);
  if (!user) notFound();
  const overview = await loadProfileOverview({
    userId: id,
    accountType: user.account_type === 'mindsetter' ? 'mindsetter' : 'member',
    isVerified: user.verification_status === 'verified',
  });
  const sections = overview?.completeness.sections ?? [];
  const section = sections.find((candidate) => sectionSlug(candidate.href) === slug);
  if (!section) notFound();

  const t = await getTranslations('admin.edit');
  const tSection = await getTranslations(`dashboard.profile.sections.${section.key}`);
  const Icon = SECTION_ICONS[section.key];
  const sectionsHref = adminProfileEditHref(id);
  const description =
    section.key === 'reelLife'
      ? tSection('editorHint', {
          min: MIN_REEL_LIFE_PHOTOS_TO_DISPLAY,
          max: MAX_REEL_LIFE_PHOTOS,
        })
      : section.key === 'philosophy'
        ? tSection('editorHint', { min: MIN_REEL_LIFE_PHOTOS_TO_DISPLAY })
        : tSection('editorHint');

  return (
    <div className="flex flex-col gap-6">
      {/* Guarded: leaving with unsaved edits asks first, same as the cabinet's "All sections". */}
      <GuardedLink
        href={sectionsHref}
        className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-primary"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        {t('allSections')}
      </GuardedLink>

      <AdminEditHeader user={user} />

      <section className={cn(ADMIN_PANEL, 'flex flex-col gap-5 p-5 sm:p-7')}>
        <div className="flex items-center gap-3.5">
          <Icon className="size-10 shrink-0 text-primary lg:size-12" />
          <div className="flex min-w-0 flex-col gap-1">
            <h2 className="font-display text-[22px] text-foreground">{tSection('title')}</h2>
            <p className="text-tiny text-muted-foreground">{description}</p>
          </div>
        </div>

        <ProfileEditTargetProvider userId={id} sectionsHref={sectionsHref}>
          <AdminProfileSectionEditor
            sectionKey={section.key}
            userId={id}
            nextHref={adminProfileEditHref(id, nextSectionHref(sections, section.key))}
          />
        </ProfileEditTargetProvider>
      </section>
    </div>
  );
}
