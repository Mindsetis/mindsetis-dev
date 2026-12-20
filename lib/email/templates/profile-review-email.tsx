import 'server-only';

import { getEmailTranslator } from '@/lib/email/i18n';
import {
  BaseLayout,
  EmailButton,
  EmailHeading,
  EmailText,
} from '@/lib/email/templates/base-layout';
import type { EmailLocale, ProfileReviewEmailProps } from '@/lib/validation/email';

export type ProfileReviewEmailComponentProps = ProfileReviewEmailProps & { locale: EmailLocale };

/**
 * `profile_review` — the team approved a profile, so it now appears in the catalog (09.12.2026).
 * Copy lives in `messages/*.json` → `email.profileReview`; a draft until the client approves it.
 */
export function ProfileReviewEmail({
  recipientName,
  actionUrl,
  locale,
}: ProfileReviewEmailComponentProps) {
  const t = getEmailTranslator(locale);
  const heading = t('profileReview.approved.heading');
  return (
    <BaseLayout previewText={heading} t={t}>
      <EmailHeading>{heading}</EmailHeading>
      <EmailText>
        {recipientName
          ? t('profileReview.greeting', { name: recipientName })
          : t('profileReview.greetingGeneric')}
      </EmailText>
      <EmailText>{t('profileReview.approved.body')}</EmailText>
      <EmailButton href={actionUrl}>{t('profileReview.approved.cta')}</EmailButton>
    </BaseLayout>
  );
}

/** Localized subject line for the `profile_review` template. */
export function profileReviewEmailSubject(locale: EmailLocale) {
  return getEmailTranslator(locale)('profileReview.approved.subject');
}
