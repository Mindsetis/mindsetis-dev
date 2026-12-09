'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import type { z } from 'zod';

import { saveMeetingLink } from '@/app/[locale]/(app)/dashboard/bookings/actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from '@/components/ui/sonner';
import { useValidationMessage } from '@/components/ui/use-validation-message';
import { meetingLinkSchema } from '@/lib/validation/sessions';

type MeetingLinkFields = z.input<typeof meetingLinkSchema>;

/**
 * Sessions Setup → "Meeting link": the link the app copies into every session the Mindsetter
 * accepts (they can still change it in the Accept dialog). Where the app makes Google Meet links
 * itself (`docs/google-meet.md`) it is the Mindsetter's own alternative and the fallback. Saves on its own through
 * `saveMeetingLink` — NOT part of the settings form below it, so it is rendered outside that
 * `<form>`; an empty value removes the saved link. Card chrome matches `SettingsCard` in
 * `SessionsSetupForm`.
 */
export function MeetingLinkCard({
  initialLink,
  autoMeet = false,
}: {
  initialLink: string;
  /** The app makes Google Meet links itself: this link is then the Mindsetter's own alternative. */
  autoMeet?: boolean;
}) {
  const t = useTranslations('dashboard.sessions.meetingLink');
  const tValidation = useValidationMessage();
  const [serverError, setServerError] = useState<string | null>(null);
  const [savedLink, setSavedLink] = useState(initialLink);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
    control,
  } = useForm<MeetingLinkFields>({
    resolver: zodResolver(meetingLinkSchema),
    defaultValues: { meetingUrl: initialLink },
  });

  const typed = useWatch({ control, name: 'meetingUrl' });
  const unchanged = (typed ?? '').trim() === savedLink;
  const fieldError = errors.meetingUrl?.message ? tValidation(errors.meetingUrl.message) : null;

  const onSubmit = handleSubmit(async ({ meetingUrl }) => {
    setServerError(null);
    const result = await saveMeetingLink({ meetingUrl });
    if (!result.ok) {
      const fieldMessage = result.error.fieldErrors?.meetingUrl?.[0];
      if (result.error.code === 'validation_error' && fieldMessage) {
        setError('meetingUrl', { message: fieldMessage });
        return;
      }
      setServerError(result.error.code === 'rate_limited' ? t('rateLimited') : t('error'));
      return;
    }
    setSavedLink(result.data.meetingUrl);
    toast.success(result.data.meetingUrl ? t('saved') : t('removed'));
  });

  return (
    <section className="flex flex-col gap-5 rounded-xl border border-[#2a2a2a] bg-card p-4 lg:p-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-medium text-foreground lg:font-normal">{t('title')}</h2>
        <p className="text-tiny text-muted-foreground">
          {autoMeet ? t('descriptionAuto') : t('description')}
        </p>
      </div>

      <form
        onSubmit={onSubmit}
        noValidate
        className="flex flex-col gap-4 lg:flex-row lg:items-start"
      >
        <div className="flex flex-1 flex-col gap-2">
          <Label htmlFor="session-meeting-link">{t('label')}</Label>
          <Input
            id="session-meeting-link"
            type="url"
            inputMode="url"
            autoComplete="off"
            placeholder={t('placeholder')}
            aria-invalid={!!fieldError}
            aria-describedby={fieldError ? 'session-meeting-link-error' : undefined}
            {...register('meetingUrl')}
          />
          {fieldError ? (
            <p id="session-meeting-link-error" role="alert" className="text-sm text-error">
              {fieldError}
            </p>
          ) : null}
          {serverError ? (
            <p role="alert" className="text-sm text-error">
              {serverError}
            </p>
          ) : null}
        </div>
        <Button
          type="submit"
          variant="outline"
          size="lg"
          loading={isSubmitting}
          disabled={unchanged}
          className="lg:mt-[26px]"
        >
          {t('save')}
        </Button>
      </form>
    </section>
  );
}
