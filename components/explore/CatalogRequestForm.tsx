'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { CheckCircle2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';

import { submitCatalogRequest } from '@/app/[locale]/(app)/explore/actions';
import { applyFieldErrors } from '@/components/auth/applyFieldErrors';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/sonner';
import { Textarea } from '@/components/ui/textarea';
import { useValidationMessage } from '@/components/ui/use-validation-message';
import {
  type CatalogRequestFields,
  catalogRequestFieldsSchema,
} from '@/lib/validation/catalog-request';

type CatalogRequestFormProps = {
  /** The catalog address without the locale (`catalogHref(tab, filters)`), sent along. */
  context: string;
  /** The signed-in visitor's email, so they need not type it. */
  defaultEmail?: string;
};

/**
 * "Didn't find what you're looking for?" — the request form at the bottom of the All tab
 * (Figma desktop `1532:19385`, mobile `1796:40729`; thank-you state `1577:23793`). Open to guests.
 *
 * Desktop: a 1300-wide card (radius 24, padding 40, #79b9e3 border + glow) with a centred 636-wide
 * form; mobile: radius 20, padding 24/20, fields stacked, labels in 12px bold uppercase. Inputs are
 * 48px (desktop) / 56px (mobile), the request box 88px / 110px. The thank-you text replaces the form
 * inside the same card (the design has no "send another" button).
 *
 * Bot filters (honeypot + time-to-submit) are checked by the Server Action for guests.
 */
export function CatalogRequestForm({ context, defaultEmail = '' }: CatalogRequestFormProps) {
  const t = useTranslations('explore.request');
  const tValidation = useValidationMessage();
  const [sent, setSent] = useState(false);
  const [website, setWebsite] = useState('');
  const [loadedAt] = useState<number>(() => Date.now());
  const successTitleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (sent) successTitleRef.current?.focus();
  }, [sent]);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CatalogRequestFields>({
    resolver: zodResolver(catalogRequestFieldsSchema),
    defaultValues: { request: '', email: defaultEmail, socialProfile: '' },
  });

  const onSubmit = handleSubmit(async (values) => {
    const result = await submitCatalogRequest({
      ...values,
      context,
      website,
      formLoadedAt: loadedAt,
    });
    if (!result.ok) {
      applyFieldErrors(setError, result.error.fieldErrors);
      if (!result.error.fieldErrors || Object.keys(result.error.fieldErrors).length === 0) {
        // The server's own message is English-only; show the localized one.
        toast.error(result.error.code === 'rate_limited' ? t('rateLimited') : t('error'));
      }
      return;
    }
    setSent(true);
  });

  const card =
    'mx-auto w-full max-w-[1300px] rounded-[20px] border border-primary bg-card px-5 py-6 shadow-glow-primary-outline md:rounded-3xl md:p-10';

  if (sent) {
    return (
      <section className={card} role="status" aria-live="polite">
        <div className="mx-auto flex max-w-[760px] flex-col items-center gap-4 text-center md:py-0">
          <CheckCircle2
            aria-hidden="true"
            strokeWidth={1.5}
            className="size-12 text-success md:size-16"
          />
          <div className="flex flex-col items-center gap-2">
            <h2
              ref={successTitleRef}
              tabIndex={-1}
              className="max-w-[560px] font-display text-[24px] leading-none text-foreground outline-none md:text-l md:leading-[1.15]"
            >
              {t('successTitle')}
              <br />
              {t('successSubtitle')}
            </h2>
            <p className="max-w-[480px] text-[12px] leading-[1.4] text-muted-foreground md:text-tiny">
              {t('successBody')}
            </p>
          </div>
        </div>
      </section>
    );
  }

  const label =
    'text-[12px] font-bold tracking-[0.3em] text-muted-foreground uppercase md:text-tiny md:font-normal md:tracking-normal md:normal-case';
  const fieldClass = 'h-14 p-3 text-sm font-normal md:h-12';
  const message = 'text-sm font-medium text-error';

  return (
    <section className={card} aria-labelledby="catalog-request-title">
      <form
        onSubmit={onSubmit}
        noValidate
        className="mx-auto flex max-w-[636px] flex-col gap-4 md:gap-5"
      >
        <div className="flex flex-col gap-2 md:-mx-8 md:items-center md:text-center">
          <h2
            id="catalog-request-title"
            className="font-display text-[24px] leading-none text-foreground md:text-l md:leading-[1.15]"
          >
            {t('title')}
          </h2>
          <p className="text-[12px] leading-[1.4] text-muted-foreground md:hidden">
            {t('subtitleMobile')}
          </p>
          <p className="hidden max-w-[700px] text-tiny text-muted-foreground md:block">
            {t('subtitle')}
          </p>
        </div>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2 md:gap-1">
            <label htmlFor="catalog-request-text" className={label}>
              {t('requestLabel')}
            </label>
            <Textarea
              id="catalog-request-text"
              placeholder={t('requestPlaceholder')}
              aria-required="true"
              aria-invalid={!!errors.request}
              aria-describedby={errors.request ? 'catalog-request-text-error' : undefined}
              className="min-h-[110px] p-3 text-sm font-normal md:min-h-[88px]"
              {...register('request')}
            />
            {errors.request ? (
              <p id="catalog-request-text-error" role="alert" className={message}>
                {tValidation(errors.request.message)}
              </p>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-3">
            <div className="flex flex-col gap-2 md:gap-1">
              <label htmlFor="catalog-request-email" className={label}>
                {t('emailLabel')}
              </label>
              <Input
                id="catalog-request-email"
                type="email"
                autoComplete="email"
                placeholder={t('emailPlaceholder')}
                aria-required="true"
                aria-invalid={!!errors.email}
                aria-describedby={errors.email ? 'catalog-request-email-error' : undefined}
                className={fieldClass}
                {...register('email')}
              />
              {errors.email ? (
                <p id="catalog-request-email-error" role="alert" className={message}>
                  {tValidation(errors.email.message)}
                </p>
              ) : null}
            </div>

            <div className="flex flex-col gap-2 md:gap-1">
              <label htmlFor="catalog-request-social" className={label}>
                {t('socialLabel')}
              </label>
              <Input
                id="catalog-request-social"
                type="text"
                autoComplete="off"
                placeholder={t('socialPlaceholder')}
                aria-invalid={!!errors.socialProfile}
                aria-describedby={errors.socialProfile ? 'catalog-request-social-error' : undefined}
                className={fieldClass}
                {...register('socialProfile')}
              />
              {errors.socialProfile ? (
                <p id="catalog-request-social-error" role="alert" className={message}>
                  {tValidation(errors.socialProfile.message)}
                </p>
              ) : null}
            </div>
          </div>
        </div>

        {/* Honeypot: invisible and unreachable for people; bots fill every input. */}
        <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
          <label htmlFor="catalog-request-website">{t('honeypotLabel')}</label>
          <input
            id="catalog-request-website"
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            value={website}
            onChange={(event) => setWebsite(event.target.value)}
          />
        </div>

        <Button type="submit" className="h-[52px] w-full" loading={isSubmitting}>
          {t('submit')}
        </Button>
      </form>
    </section>
  );
}
