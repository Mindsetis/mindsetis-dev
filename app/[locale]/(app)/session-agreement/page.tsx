import { setRequestLocale } from 'next-intl/server';

import { LegalPage } from '@/components/legal/LegalPage';
import { pageTitle } from '@/i18n/page-metadata';

type SessionAgreementPageProps = {
  params: Promise<{ locale: string }>;
};

export async function generateMetadata({ params }: SessionAgreementPageProps) {
  const { locale } = await params;
  return pageTitle(locale, 'legal.sessionAgreement');
}

/**
 * Session Agreement — what the checkbox on the last booking step refers to (client call
 * 10.12.2026; no Figma frame, same layout as the other legal documents). Public, so anyone can read
 * it before signing in. The text is our draft until the client approves hers: when it changes,
 * change `SESSION_AGREEMENT_VERSION` (`lib/sessions/rules.ts`) with it.
 */
export default async function SessionAgreementPage({ params }: SessionAgreementPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  return <LegalPage namespace="legal.sessionAgreement" />;
}
