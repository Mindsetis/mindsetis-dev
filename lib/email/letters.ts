import 'server-only';

import { enqueueEmail } from '@/lib/email';
import type { Letter } from '@/lib/validation/letters';

/**
 * Queue a letter the team wrote in the admin panel (`lib/validation/letters.ts`). Uses the
 * free-form `generic` template: the subject is also the heading. Returns whether it was queued —
 * a failure is logged and never undoes the decision it belongs to, but the admin is told.
 */
export async function sendTeamLetter({
  to,
  toName,
  letter,
  button,
  dedupKey,
}: {
  to: string;
  toName?: string | null;
  letter: Letter;
  button?: { url: string; label: string };
  dedupKey: string;
}): Promise<boolean> {
  try {
    await enqueueEmail({
      to,
      toName: toName?.trim() || undefined,
      templateKey: 'generic',
      locale: 'en',
      props: {
        heading: letter.subject,
        body: letter.body,
        actionUrl: button?.url,
        actionLabel: button?.label,
      },
      dedupKey,
    });
    return true;
  } catch (cause) {
    console.error(`[letters] ${dedupKey} was not queued:`, cause);
    return false;
  }
}
