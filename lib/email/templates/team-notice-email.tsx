import 'server-only';

import { getEmailTranslator } from '@/lib/email/i18n';
import {
  BaseLayout,
  EmailButton,
  EmailHeading,
  EmailText,
} from '@/lib/email/templates/base-layout';
import type { EmailLocale, TeamNoticeEmailProps, TeamNoticeKind } from '@/lib/validation/email';

export type TeamNoticeEmailComponentProps = TeamNoticeEmailProps & { locale: EmailLocale };

/**
 * `team_notice` — an internal email to the team inbox (`TEAM_INBOX_EMAIL`, 09.12.2026) about
 * something new in the admin panel. Like `support_request`, the copy is plain English constants
 * (the admin panel is English-only); everything user-supplied goes through React's text escaping.
 */
const COPY: Record<TeamNoticeKind, { heading: string; cta: string }> = {
  catalog_request: { heading: 'New request from the catalog', cta: 'Open requests' },
  ambassador_application: { heading: 'New ambassador application', cta: 'Open applications' },
  session_report: { heading: 'A session was reported', cta: 'Open the report' },
  profile_review: { heading: 'A profile is waiting for review', cta: 'Review the profile' },
  profile_resubmitted: {
    heading: 'A profile was sent for review again',
    cta: 'Review the profile',
  },
  new_mindsetter: { heading: 'A member became a Mindsetter', cta: 'Open the profile' },
};

export function TeamNoticeEmail({
  kind,
  rows,
  message,
  actionUrl,
  locale,
}: TeamNoticeEmailComponentProps) {
  const t = getEmailTranslator(locale);
  const copy = COPY[kind];
  return (
    <BaseLayout previewText={copy.heading} t={t}>
      <EmailHeading>{copy.heading}</EmailHeading>
      {rows.map((row) => (
        <EmailText key={row.label}>
          <strong>{row.label}:</strong> {row.value}
        </EmailText>
      ))}
      {message ? (
        <EmailText>
          <span style={{ whiteSpace: 'pre-wrap' }}>{message}</span>
        </EmailText>
      ) : null}
      <EmailButton href={actionUrl}>{copy.cta}</EmailButton>
    </BaseLayout>
  );
}

/** Subject: the heading plus the first row's value (a name or an email). CR/LF stripped. */
export function teamNoticeEmailSubject({ kind, rows }: TeamNoticeEmailProps): string {
  const first = rows[0]?.value.replace(/[\r\n]+/g, ' ').slice(0, 80);
  return first ? `${COPY[kind].heading} — ${first}` : COPY[kind].heading;
}
