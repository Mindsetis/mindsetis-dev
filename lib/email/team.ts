import 'server-only';

import { siteUrl } from '@/lib/auth/site-url';
import { getTeamInboxEmail } from '@/lib/config/team-inbox';
import type { TeamNoticeEmailProps, TeamNoticeKind } from '@/lib/validation/email';

import { enqueueEmail } from './send';

type TeamRow = { label: string; value: string | null | undefined };

/**
 * Tell the team inbox (`TEAM_INBOX_EMAIL`, e.g. info@mindsetis.com) that something new is waiting
 * in the admin panel. Best effort: no inbox configured → nothing is sent; a failure is logged and
 * never breaks the user's action. `dedupKey` keeps a retried action from emailing twice.
 */
export async function notifyTeam({
  kind,
  rows,
  message,
  adminPath,
  dedupKey,
  replyTo,
}: {
  kind: TeamNoticeKind;
  rows: TeamRow[];
  message?: string | null;
  /** Admin page without the locale, e.g. `/admin/requests`. */
  adminPath: string;
  dedupKey: string;
  /** The person's email, so the team can answer straight from the inbox. */
  replyTo?: string | null;
}): Promise<void> {
  const to = getTeamInboxEmail();
  if (!to) return;
  try {
    const props: TeamNoticeEmailProps = {
      kind,
      rows: rows
        .filter((row): row is { label: string; value: string } => Boolean(row.value?.trim()))
        .map((row) => ({ label: row.label, value: row.value.trim().slice(0, 500) }))
        .slice(0, 12),
      message: message?.trim() ? message.trim().slice(0, 5000) : undefined,
      actionUrl: siteUrl(adminPath),
    };
    await enqueueEmail({
      to,
      templateKey: 'team_notice',
      props,
      dedupKey: `team:${dedupKey}`,
      replyTo: replyTo ?? undefined,
    });
  } catch (error) {
    console.error(`[team-notice] ${kind} email failed:`, error);
  }
}
