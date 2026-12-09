import { ArrowLeft } from 'lucide-react';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Fragment } from 'react';
import { z } from 'zod';

import { AdminEditHeader } from '@/components/admin/AdminEditHeader';
import { ProfileSectionCard } from '@/components/dashboard/ProfileSectionCard';
import { Link } from '@/i18n/navigation';
import { requireAdminPermission } from '@/lib/admin/access';
import { adminProfileEditHref } from '@/lib/admin/profile-edit';
import { getAdminUser } from '@/lib/admin/queries';
import { loadProfileOverview } from '@/lib/profile/cabinet';
import { getSectionSummaryBuilder } from '@/lib/profile/section-summary';

type AdminEditProfilePageProps = { params: Promise<{ locale: string; id: string }> };

/**
 * Admin → user → "Edit profile": the person's own cabinet section list (same sections, order and
 * summaries — `loadProfileOverview` + `getSectionSummaryBuilder`), each card opening the admin
 * twin of that section's editor. A Member has Hero and Social links; a Mindsetter all thirteen.
 */
export default async function AdminEditProfilePage({ params }: AdminEditProfilePageProps) {
  const { locale, id } = await params;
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
  if (!overview) notFound();

  const t = await getTranslations('admin.edit');
  const tProfile = await getTranslations('dashboard.profile');
  const summaryFor = await getSectionSummaryBuilder(overview.summaries);

  return (
    <div className="flex flex-col gap-6">
      <Link
        href={`/admin/users/${id}`}
        className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-primary"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        {t('backToCard')}
      </Link>

      <AdminEditHeader user={user} />

      <div className="flex flex-col gap-3">
        {overview.completeness.sections.map((section, index) => (
          <Fragment key={section.key}>
            {overview.accountType === 'mindsetter' && index === 2 ? (
              <div className="mt-2 flex flex-col gap-1 lg:mt-3">
                <h2 className="font-display text-lg font-normal text-foreground">
                  {tProfile('mindsetterGroup.title')}
                </h2>
              </div>
            ) : null}
            <ProfileSectionCard
              sectionKey={section.key}
              href={adminProfileEditHref(id, section.href)}
              title={tProfile(`sections.${section.key}.title`)}
              summary={summaryFor(section)}
            />
          </Fragment>
        ))}
      </div>
    </div>
  );
}
