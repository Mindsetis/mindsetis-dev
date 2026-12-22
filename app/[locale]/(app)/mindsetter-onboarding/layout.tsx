import { redirect } from '@/i18n/navigation';
import { getSessionContext } from '@/lib/auth/guards';

type MindsetterOnboardingLayoutProps = {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
};

/**
 * Only a gate, no markup: a blocked account can't save any step of the wizard, so it goes to the
 * cabinet, where `BlockedAccountBanner` explains why (22.12.2026). The Server Actions refuse on
 * their own (`requireActiveUser`).
 */
export default async function MindsetterOnboardingLayout({
  children,
  params,
}: MindsetterOnboardingLayoutProps) {
  const { locale } = await params;
  const session = await getSessionContext();
  if (session?.profile?.is_blocked) redirect({ href: '/dashboard/profile', locale });
  return children;
}
