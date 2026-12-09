import 'server-only';

import { z } from 'zod';

/**
 * Where the site's notices for the Mindsetis team go (new catalog request, ambassador application,
 * session report, profile waiting for review) — `TEAM_INBOX_EMAIL`, e.g. `info@mindsetis.com` on
 * production. Deliberately NO default: an environment without the variable (local, preview) sends
 * no team emails at all, so a test run can never write to the client's real mailbox. The admin
 * panel's counters work either way.
 */
export function getTeamInboxEmail(): string | null {
  const value = process.env.TEAM_INBOX_EMAIL?.trim();
  if (!value) return null;
  return z.string().email().safeParse(value).success ? value : null;
}
