'use client';

import { useTranslations } from 'next-intl';
import { type FormEvent, type ReactNode, useId, useRef, useState } from 'react';

import { ADMIN_FIELD } from '@/components/admin/ui';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import {
  changesLetterSchema,
  type Letter,
  LETTER_BODY_MAX,
  LETTER_NOTE_MAX,
  LETTER_SUBJECT_MAX,
  letterNoteSchema,
  letterSchema,
} from '@/lib/validation/letters';

const LETTER_ERRORS = [
  'subjectRequired',
  'subjectMax',
  'bodyRequired',
  'bodyMax',
  'placeholder',
  'changesMissing',
  'noteRequired',
  'noteMax',
] as const;
type LetterError = (typeof LETTER_ERRORS)[number];
type LetterField = 'note' | 'subject' | 'body';

export type LetterResult = {
  /** `null` = the admin chose to decide without an email. */
  letter: Letter | null;
  /** "What to change" — only with `askForChanges`. */
  note: string;
};

type LetterFormProps = {
  draft: Letter;
  confirmLabel: string;
  /** Given → the email can be switched off, and the button then says this. */
  confirmWithoutEmailLabel?: string;
  danger?: boolean;
  /** Rejecting a profile: a separate "What to change" field that goes into the letter. */
  askForChanges?: { initial: string };
  /** A note above the fields, e.g. "this person has no account yet". */
  notice?: ReactNode;
  isPending: boolean;
  onCancel: () => void;
  onSubmit: (result: LetterResult) => void;
};

type LetterDialogProps = Omit<LetterFormProps, 'onCancel'> & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
};

function toError(message: string | undefined): LetterError | undefined {
  return LETTER_ERRORS.find((code) => code === message);
}

/** The form itself; mounted anew each time the dialog opens, so it always starts from the draft. */
function LetterForm({
  draft,
  confirmLabel,
  confirmWithoutEmailLabel,
  danger = false,
  askForChanges,
  notice,
  isPending,
  onCancel,
  onSubmit,
}: LetterFormProps) {
  const t = useTranslations('admin.letters');
  const uid = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const [note, setNote] = useState(askForChanges?.initial ?? '');
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
  const [sendEmail, setSendEmail] = useState(true);
  const [errors, setErrors] = useState<Partial<Record<LetterField, LetterError>>>({});

  const clear = (field: LetterField) =>
    setErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const next: Partial<Record<LetterField, LetterError>> = {};
    let letter: Letter | null = null;

    if (askForChanges) {
      const parsedNote = letterNoteSchema.safeParse(note);
      if (!parsedNote.success) next.note = toError(parsedNote.error.issues[0]?.message);
    }
    if (sendEmail) {
      const parsed = (askForChanges ? changesLetterSchema : letterSchema).safeParse({
        subject,
        body,
      });
      if (parsed.success) letter = parsed.data;
      else {
        for (const issue of parsed.error.issues) {
          const field = issue.path[0] === 'subject' ? 'subject' : 'body';
          next[field] ??= toError(issue.message);
        }
      }
    }

    setErrors(next);
    const firstInvalid = (['note', 'subject', 'body'] as const).find((field) => next[field]);
    if (firstInvalid) {
      formRef.current?.querySelector<HTMLElement>(`[name="${firstInvalid}"]`)?.focus();
      return;
    }
    onSubmit({ letter, note: note.trim() });
  };

  const describedBy = (field: LetterField, hintId?: string) =>
    [errors[field] ? `${uid}-${field}-error` : null, hintId].filter(Boolean).join(' ') || undefined;

  const errorLine = (field: LetterField) =>
    errors[field] ? (
      <p id={`${uid}-${field}-error`} role="alert" className="text-sm text-error">
        {t(`errors.${errors[field]}`)}
      </p>
    ) : null;

  return (
    <form ref={formRef} onSubmit={submit} noValidate className="flex min-w-0 flex-col gap-4">
      {notice ? (
        <p className="rounded-lg bg-white/[0.06] px-3 py-2 text-sm text-foreground">{notice}</p>
      ) : null}

      {askForChanges ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${uid}-note`} className="text-sm font-bold text-foreground">
            {t('noteLabel')}
          </label>
          <textarea
            id={`${uid}-note`}
            name="note"
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
              clear('note');
            }}
            maxLength={LETTER_NOTE_MAX}
            rows={3}
            placeholder={t('notePlaceholder')}
            aria-invalid={Boolean(errors.note)}
            aria-describedby={describedBy('note', `${uid}-note-hint`)}
            className={cn(ADMIN_FIELD, 'h-auto py-2', errors.note && 'border-error')}
          />
          {errorLine('note')}
          <p id={`${uid}-note-hint`} className="text-sm text-muted-foreground">
            {t('noteHint')}
          </p>
        </div>
      ) : null}

      {confirmWithoutEmailLabel ? (
        <label className="flex w-fit cursor-pointer items-center gap-2.5 text-sm font-bold text-foreground">
          <input
            type="checkbox"
            checked={sendEmail}
            onChange={(event) => setSendEmail(event.target.checked)}
            className="size-4 accent-primary"
          />
          {t('sendEmail')}
        </label>
      ) : null}

      {sendEmail ? (
        <>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${uid}-subject`} className="text-sm font-bold text-foreground">
              {t('subjectLabel')}
            </label>
            <input
              id={`${uid}-subject`}
              name="subject"
              value={subject}
              onChange={(event) => {
                setSubject(event.target.value);
                clear('subject');
              }}
              maxLength={LETTER_SUBJECT_MAX}
              aria-invalid={Boolean(errors.subject)}
              aria-describedby={describedBy('subject')}
              className={cn(ADMIN_FIELD, errors.subject && 'border-error')}
            />
            {errorLine('subject')}
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${uid}-body`} className="text-sm font-bold text-foreground">
              {t('bodyLabel')}
            </label>
            <textarea
              id={`${uid}-body`}
              name="body"
              value={body}
              onChange={(event) => {
                setBody(event.target.value);
                clear('body');
              }}
              maxLength={LETTER_BODY_MAX}
              rows={13}
              aria-invalid={Boolean(errors.body)}
              aria-describedby={describedBy('body', `${uid}-body-hint`)}
              className={cn(ADMIN_FIELD, 'h-auto py-2 leading-6', errors.body && 'border-error')}
            />
            {errorLine('body')}
            <p id={`${uid}-body-hint`} className="text-sm text-muted-foreground">
              {askForChanges ? `${t('buttonHint')} ` : null}
              {t('bodyHint')}
            </p>
          </div>
        </>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="outline" size="sm" disabled={isPending} onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button
          type="submit"
          size="sm"
          variant={danger ? 'outline' : 'primary'}
          disabled={isPending}
          className={cn(
            danger &&
              'border-error/60 text-error hover:border-error hover:bg-error/10 hover:text-error active:text-error',
          )}
        >
          {sendEmail ? confirmLabel : confirmWithoutEmailLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * A decision that comes with a letter (15.12.2026): the draft is already filled in and can be
 * edited before it goes out. Used for rejecting a profile, blocking an account and answering an
 * ambassador application. Unfinished [placeholders] are refused here and again by the server.
 */
export function LetterDialog({
  open,
  onOpenChange,
  title,
  description,
  ...form
}: LetterDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => !form.isPending && onOpenChange(next)}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="break-words">{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <LetterForm {...form} onCancel={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}
