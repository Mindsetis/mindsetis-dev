import { z } from 'zod';

/**
 * Letters the team sends from the admin panel (client call 10.12.2026): a ready draft that can be
 * edited before it goes out — "your profile needs changes", "we've closed your account", an
 * ambassador accepted / declined. Drafts live in `messages/en.json` → `admin.letters`. Client-safe:
 * the dialog and the Server Actions validate with the same schemas.
 *
 * Error messages here are CODES (`admin.letters.errors.<code>`), not text.
 */
export const LETTER_SUBJECT_MAX = 150;
export const LETTER_BODY_MAX = 3500;
export const LETTER_NOTE_MAX = 1000;

/** In the "needs changes" letter this is replaced with the team's note (`fillLetterChanges`). */
export const LETTER_CHANGES_PLACEHOLDER = '[What to change]';

/** A part of the draft somebody still has to write, e.g. "[Next step]". Never sent as is. */
const UNFILLED_PLACEHOLDER = /\[[^[\]\n]+\]/;

const subject = z
  .string()
  .transform((value) => value.replace(/\s+/g, ' ').trim())
  .pipe(
    z
      .string()
      .min(1, 'subjectRequired')
      .max(LETTER_SUBJECT_MAX, 'subjectMax')
      .refine((value) => !UNFILLED_PLACEHOLDER.test(value), 'placeholder'),
  );

const body = z.string().trim().min(1, 'bodyRequired').max(LETTER_BODY_MAX, 'bodyMax');

export const letterSchema = z.object({
  subject,
  body: body.refine((value) => !UNFILLED_PLACEHOLDER.test(value), 'placeholder'),
});
export type Letter = z.infer<typeof letterSchema>;

/**
 * The "needs changes" letter: its own placeholder must stay, once — that is where the note goes, so
 * the email always says what the account says. Any other placeholder is refused.
 */
export const changesLetterSchema = z.object({
  subject,
  body: body
    .refine((value) => value.includes(LETTER_CHANGES_PLACEHOLDER), 'changesMissing')
    .refine(
      (value) => !UNFILLED_PLACEHOLDER.test(value.replace(LETTER_CHANGES_PLACEHOLDER, '')),
      'placeholder',
    ),
});

/** What the person has to change; also shown in their account. */
export const letterNoteSchema = z
  .string()
  .trim()
  .min(1, 'noteRequired')
  .max(LETTER_NOTE_MAX, 'noteMax');

/** A name for the greeting; brackets in it would read as an unfinished placeholder. */
export function letterName(name: string | null | undefined, fallback: string): string {
  return name?.replace(/[[\]]/g, '').trim() || fallback;
}

export function fillLetterChanges(letter: Letter, note: string): Letter {
  return { ...letter, body: letter.body.replace(LETTER_CHANGES_PLACEHOLDER, () => note) };
}
