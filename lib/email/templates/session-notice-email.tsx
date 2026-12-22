import 'server-only';

import { getEmailTranslator } from '@/lib/email/i18n';
import {
  BaseLayout,
  EmailButton,
  EmailHeading,
  EmailText,
} from '@/lib/email/templates/base-layout';
import type { EmailLocale, SessionNoticeEmailProps } from '@/lib/validation/email';

export type SessionNoticeEmailComponentProps = SessionNoticeEmailProps & { locale: EmailLocale };

/**
 * `session_notice` — every email about a free 1:1 session (step 1, 01.12.2026): a new request
 * (to the Mindsetter), accepted / declined (to the booker), cancelled (to the other side) and the
 * 24 h / 1 h reminders (to both). Copy lives in `messages/*.json` → `email.sessionNotice`; it is a
 * draft until the client approves the texts. The time is pre-formatted in the recipient's zone.
 */
export function SessionNoticeEmail({
  kind,
  recipientName,
  otherName,
  whenLabel,
  durationMin,
  topic,
  message,
  meetingUrl,
  actionUrl,
  newWhenLabel,
  rating,
  note,
  locale,
}: SessionNoticeEmailComponentProps) {
  const t = getEmailTranslator(locale);
  const values = { name: otherName, when: whenLabel, minutes: durationMin, rating: rating ?? 0 };
  // Only the kinds whose copy has a `note` line print it (review text / the reason given).
  const noteLine =
    note &&
    (kind === 'review_received' ||
      kind === 'cancelled_by_admin' ||
      kind === 'declined' ||
      kind === 'cancelled')
      ? t(`sessionNotice.${kind}.note`, { note })
      : null;
  const heading = t(`sessionNotice.${kind}.heading`, values);
  return (
    <BaseLayout previewText={heading} t={t}>
      <EmailHeading>{heading}</EmailHeading>
      <EmailText>
        {recipientName
          ? t('sessionNotice.greeting', { name: recipientName })
          : t('sessionNotice.greetingGeneric')}
      </EmailText>
      <EmailText>{t(`sessionNotice.${kind}.body`, values)}</EmailText>
      {noteLine ? <EmailText>{noteLine}</EmailText> : null}
      <EmailText>{t('sessionNotice.when', values)}</EmailText>
      {newWhenLabel ? (
        <EmailText>{t('sessionNotice.newWhen', { when: newWhenLabel })}</EmailText>
      ) : null}
      {topic ? <EmailText>{t('sessionNotice.topic', { topic })}</EmailText> : null}
      {message ? <EmailText>{t('sessionNotice.message', { message })}</EmailText> : null}
      {meetingUrl ? <EmailText>{t('sessionNotice.meeting', { url: meetingUrl })}</EmailText> : null}
      <EmailButton href={actionUrl}>{t(`sessionNotice.${kind}.cta`)}</EmailButton>
    </BaseLayout>
  );
}

/** Localized subject line for the `session_notice` template. */
export function sessionNoticeEmailSubject(props: SessionNoticeEmailProps, locale: EmailLocale) {
  return getEmailTranslator(locale)(`sessionNotice.${props.kind}.subject`, {
    name: props.otherName,
    when: props.whenLabel,
  });
}
