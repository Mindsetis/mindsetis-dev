import 'server-only';

import { Fragment } from 'react';

import { getEmailTranslator } from '@/lib/email/i18n';
import {
  BaseLayout,
  EmailButton,
  EmailHeading,
  EmailText,
} from '@/lib/email/templates/base-layout';
import type { EmailLocale, GenericEmailProps } from '@/lib/validation/email';

export type GenericEmailComponentProps = GenericEmailProps & { locale: EmailLocale };

/**
 * `generic` template — free-form heading/body/CTA for one-off or future admin-composed
 * sends (spec §5.14 admin-manageable templates). Unlike `verification`/`password_reset`,
 * the copy is caller-supplied rather than pulled from the `email` i18n namespace — only
 * the shared `<BaseLayout>` chrome (header/footer) is localized. Used for the letters the team
 * edits in the admin panel (`lib/email/letters.ts`): a blank line starts a new paragraph, a
 * single line break stays a line break.
 */
export function GenericEmail({
  heading,
  body,
  actionUrl,
  actionLabel,
  locale,
}: GenericEmailComponentProps) {
  const t = getEmailTranslator(locale);
  return (
    <BaseLayout previewText={heading} t={t}>
      <EmailHeading>{heading}</EmailHeading>
      {body.split(/\n\s*\n/).map((paragraph, index) => (
        <EmailText key={index}>
          {paragraph.split('\n').map((line, lineIndex) => (
            <Fragment key={lineIndex}>
              {lineIndex > 0 ? <br /> : null}
              {line}
            </Fragment>
          ))}
        </EmailText>
      ))}
      {actionUrl && actionLabel ? <EmailButton href={actionUrl}>{actionLabel}</EmailButton> : null}
    </BaseLayout>
  );
}

/** Subject line for the `generic` template — the caller-supplied heading, verbatim. */
export function genericEmailSubject(props: GenericEmailProps): string {
  return props.heading;
}
