import { ShieldAlert } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { HelpSupportButton } from '@/components/support/HelpSupportButton';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

/**
 * Shown at the top of every cabinet screen while the team has the account blocked (22.12.2026):
 * what that means and how to reach us. Saving is refused by the Server Actions
 * (`requireActiveUser`) and by the database; this is the explanation, not the protection.
 */
export async function BlockedAccountBanner({ email }: { email: string }) {
  const t = await getTranslations('dashboard.blocked');

  return (
    <Alert variant="destructive">
      <ShieldAlert aria-hidden="true" />
      <AlertTitle>{t('title')}</AlertTitle>
      <AlertDescription>
        <p>{t('body')}</p>
        <HelpSupportButton email={email} size="sm" variant="outline" className="mt-2">
          {t('cta')}
        </HelpSupportButton>
      </AlertDescription>
    </Alert>
  );
}
