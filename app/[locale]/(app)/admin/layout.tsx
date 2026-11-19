import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import type { ReactNode } from 'react';

import { AdminNav } from '@/components/admin/AdminNav';
import { redirect } from '@/i18n/navigation';
import { getAdminNavBadges } from '@/lib/admin/queries';
import { getCurrentUser, getStaffRole } from '@/lib/auth/guards';
import { LOGIN_PATH } from '@/lib/auth/onboarding-progress';

type AdminLayoutProps = {
  children: ReactNode;
  params: Promise<{ locale: string }>;
};

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'admin.meta' });
  return { title: t('title'), robots: { index: false, follow: false } };
}

/**
 * Admin panel shell (step 1, 14.11.2026). Only the `admin` role gets in — the client's decision
 * for now ("поки з однією роллю Admin"); moderators are not used yet.
 *
 * Three layers keep non-admins out: the middleware bounces non-staff from `/admin` before
 * rendering, this layout 404s anyone whose role is not `admin`, and every Server Action re-checks
 * with `requireStaff('admin')` (RLS then applies to each query on top).
 */
export default async function AdminLayout({ children, params }: AdminLayoutProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const user = await getCurrentUser();
  if (!user) {
    redirect({ href: LOGIN_PATH, locale });
    return null;
  }
  const role = await getStaffRole(user.id);
  if (role !== 'admin') notFound();
  const badges = await getAdminNavBadges();

  // Full screen width (owner's request, 14.11.2026): no 1440px cap like the public pages — tables
  // and lists use every pixel on a wide monitor; only a gutter is kept at the edges.
  return (
    <div className="flex w-full flex-col gap-6 px-4 pt-6 pb-20 sm:px-6 lg:flex-row lg:gap-10 lg:px-10 lg:pt-10 lg:pb-[100px]">
      <AdminNav badges={badges} />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
