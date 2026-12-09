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
 * `profile_review` — the team's decision on a profile before it appears in the catalog
 * (09.12.2026): approved (now in Explore) or not approved (page hidden, with the team's note).
 * Copy lives in `messages/*.json` → `email.profileReview`; a draft until the client approves it.
 */
export function ProfileReviewEmail({
  decision,
  recipientName,
  note,
  actionUrl,
  locale,
}: ProfileReviewEmailComponentProps) {
  const t = getEmailTranslator(locale);
  const heading = t(`profileReview.${decision}.heading`);
  return (
    <BaseLayout previewText={heading} t={t}>
      <EmailHeading>{heading}</EmailHeading>
      <EmailText>
        {recipientName
          ? t('profileReview.greeting', { name: recipientName })
          : t('profileReview.greetingGeneric')}
      </EmailText>
      <EmailText>{t(`profileReview.${decision}.body`)}</EmailText>
      {decision === 'rejected' && note ? (
        <EmailText>{t('profileReview.rejected.note', { note })}</EmailText>
      ) : null}
      {decision === 'rejected' ? <EmailText>{t('profileReview.rejected.help')}</EmailText> : null}
      <EmailButton href={actionUrl}>{t(`profileReview.${decision}.cta`)}</EmailButton>
    </BaseLayout>
  );
}

/** Localized subject line for the `profile_review` template. */
export function profileReviewEmailSubject(props: ProfileReviewEmailProps, locale: EmailLocale) {
  return getEmailTranslator(locale)(`profileReview.${props.decision}.subject`);
}
