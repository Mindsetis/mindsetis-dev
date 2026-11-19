'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { saveHeroSection } from '@/app/[locale]/(app)/dashboard/profile/actions';
import { applyActionFailure } from '@/components/auth/applyFieldErrors';
import { useProfileEditTarget } from '@/components/dashboard/profile-edit-target';
import { useSectionDirtyGuard } from '@/components/dashboard/unsaved-changes';
import { useCabinetSaved } from '@/components/dashboard/use-cabinet-saved';
import { CityCombobox, type CitySelection } from '@/components/geo/CityCombobox';
import { AvatarUpload } from '@/components/member-profile/AvatarUpload';
import { InterestsPicker } from '@/components/member-profile/InterestsPicker';
import { LanguagesMultiSelect } from '@/components/member-profile/LanguagesMultiSelect';
import { StepActions } from '@/components/mindsetter-onboarding/StepActions';
import { Combobox } from '@/components/ui/combobox';
import { FieldHint } from '@/components/ui/field-hint';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { type FormBanner, FormErrorAlert } from '@/components/ui/form-error-alert';
import { revealOnInvalid } from '@/components/ui/form-errors';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useRouter } from '@/i18n/navigation';
import { getIndustryOptions, getLanguageOptions } from '@/lib/constants/catalog-labels';
import type { IndustryValue } from '@/lib/constants/industries';
import { OTHER_INDUSTRY_VALUE } from '@/lib/constants/industries';
import type { InterestValue } from '@/lib/constants/interests';
import { buildLanguageAliases, type LanguageValue } from '@/lib/constants/languages';
import type { CountryOption } from '@/lib/geo/countries';
import { appendAvatarToFormData } from '@/lib/media/avatar-framing';
import { MAX_INDUSTRIES, MAX_INDUSTRY_CUSTOM_LENGTH } from '@/lib/validation/build-profile';
import { createHeroSchema, type HeroInput } from '@/lib/validation/dashboard-profile';
import { MAX_ABOUT_LENGTH, MAX_BIO_LENGTH } from '@/lib/validation/member-profile';

export type HeroFormProps = {
  initialFullName: string;
  initialLastName: string;
  initialUsername: string;
  initialCountryCode?: string;
  initialCity?: CitySelection | null;
  countries: readonly CountryOption[];
  initialLanguages?: LanguageValue[];
  initialBio?: string;
  initialAbout?: string;
  initialInterestIds?: InterestValue[];
  initialAvatarUrl?: string | null;
  initialCompany?: string;
  initialRole?: string;
  initialIndustries?: IndustryValue[];
  initialIndustryCustom?: string;
  /** Where "Save & Next" navigates once saved — the next card in cabinet section order, computed
   * by the page via `lib/profile/completeness.ts#nextSectionHref` (Release-1 C3). */
  nextHref: string;
};

/**
 * Cabinet → My Profile → "Hero" editor (Figma `613:4445`).
 *
 * The FIELDS, their order, and their styling are lifted from the registration wizard — this
 * screen edits exactly what sign-up (names), step 3 (`MemberProfileForm`: nickname, location,
 * languages, bio, about, photo, interests) and step 4 (`BuildProfileForm`: company, role,
 * industry) collected, so it reuses the same controls (`AvatarUpload`, `CityCombobox`,
 * `LanguagesMultiSelect`, `InterestsPicker`, `Combobox`) and the same i18n copy rather than
 * inventing a second visual language for the same data (user decision, 2026-08-10).
 *
 * ONE DEVIATION FROM THE FIGMA FRAME, flagged for review: the mock puts "Upload profile photo" at
 * the very top of the section, above First name. This keeps the wizard's own order (photo after
 * About, before Interests) because the instruction was to carry the onboarding fields over "in
 * their sequence". Moving it is a one-block cut/paste if the mock should win.
 *
 * It is NOT a separate form component from `MemberProfileForm` by accident: that one submits
 * profile fields and social links together and then advances the wizard, which is wrong for a
 * cabinet where each section saves independently (see `../../app/[locale]/dashboard/profile/
 * actions.ts` for why the Server Actions are split too).
 */
export function HeroForm({
  initialFullName,
  initialLastName,
  initialUsername,
  initialCountryCode,
  initialCity,
  countries,
  initialLanguages,
  initialBio,
  initialAbout,
  initialInterestIds,
  initialAvatarUrl,
  initialCompany,
  initialRole,
  initialIndustries,
  initialIndustryCustom,
  nextHref,
}: HeroFormProps) {
  const t = useTranslations('auth');
  const tCabinet = useTranslations('dashboard.profile');
  const tCatalog = useTranslations('catalog');
  const locale = useLocale();
  const router = useRouter();
  const notifySaved = useCabinetSaved();
  const editTarget = useProfileEditTarget();
  const [formError, setFormError] = useState<FormBanner>(null);

  // A photo is only mandatory when the profile doesn't already have one — editing must never
  // force re-picking a file that's already saved (same contract as the wizard's step 3).
  const hasExistingAvatar = Boolean(initialAvatarUrl);

  const form = useForm<HeroInput>({
    // `revealOnInvalid` focuses the first error in page order; RHF's own focus would fight it.
    shouldFocusError: false,
    resolver: zodResolver(createHeroSchema({ avatarRequired: !hasExistingAvatar })),
    mode: 'onChange',
    defaultValues: {
      fullName: initialFullName,
      lastName: initialLastName,
      username: initialUsername,
      countryCode: initialCountryCode ?? '',
      cityGeonameId: initialCity ? String(initialCity.geonameId) : '',
      languages: initialLanguages ?? [],
      bio: initialBio ?? '',
      about: initialAbout ?? '',
      interestIds: initialInterestIds ?? [],
      company: initialCompany ?? '',
      role: initialRole ?? '',
      industries: initialIndustries ?? [],
      industryCustom: initialIndustryCustom ?? '',
      // Declared even though it is always `undefined` here (editing never pre-fills a File — the
      // saved photo lives in `initialAvatarUrl`). React Hook Form derives `isDirty` from
      // `!deepEqual(values, defaultValues)`, and its `deepEqual` rejects on key COUNT before it
      // ever compares values. The `avatar` field registers on mount and adds that key to the
      // values object, so leaving it out here made a freshly opened, untouched form report itself
      // dirty — `dirtyFields` empty, every value identical, `isDirty` true — which fired the
      // "unsaved changes" guard on the way out (measured live 2026-09-19).
      avatar: undefined,
    },
  });

  // Reported up to the shared "unsaved changes" guard (Release-1 C-continuation, 2026-09-19) so
  // every exit path — not just this form's own "Back" — can ask before leaving a dirty edit.
  useSectionDirtyGuard(form.formState.isDirty);

  const bioValue = useWatch({ control: form.control, name: 'bio' }) ?? '';
  const aboutValue = useWatch({ control: form.control, name: 'about' }) ?? '';
  const industriesValue = useWatch({ control: form.control, name: 'industries' }) ?? [];
  const hasOtherIndustry = industriesValue.includes(OTHER_INDUSTRY_VALUE);

  // The city's display data lives outside RHF: the validated value is just the GeoNames id, and
  // the Server Action re-derives every label from the reference tables.
  const [selectedCity, setSelectedCity] = useState<CitySelection | null>(initialCity ?? null);
  const countryCodeValue = useWatch({ control: form.control, name: 'countryCode' }) ?? '';

  const languageOptions = useMemo(
    () =>
      getLanguageOptions(locale).map((language) => ({
        value: language.value,
        label: language.label,
        // The English name stays searchable when the list is shown in another language.
        keywords: [
          language.englishLabel,
          ...buildLanguageAliases(language.code, language.englishLabel),
        ],
      })),
    [locale],
  );

  const industryOptions = useMemo(() => getIndustryOptions(tCatalog, locale), [tCatalog, locale]);

  const countryOptions = useMemo(
    () =>
      countries.map((country) => ({
        value: country.code,
        label: country.name,
        keywords: country.searchNames,
      })),
    [countries],
  );

  const onSubmit = form.handleSubmit(async (values, event) => {
    setFormError(null);

    // Built as `FormData` (not a plain object) so the avatar `File` survives the Server Action
    // boundary — `createAction` accepts either shape.
    const formData = new FormData();
    formData.append('fullName', values.fullName);
    formData.append('lastName', values.lastName);
    formData.append('username', values.username);
    formData.append('countryCode', values.countryCode);
    formData.append('cityGeonameId', values.cityGeonameId);
    for (const language of values.languages) formData.append('languages', language);
    formData.append('bio', values.bio);
    if (values.about) formData.append('about', values.about);
    // Omitted when no new file was picked — the action then keeps the stored `avatar_url`. When
    // the photo was edited in the re-crop editor this also uploads the uncropped original
    // (straight to Storage, it's too big for the action body) and adds the frame. `false` = that
    // upload failed; nothing was sent, so there is nothing to roll back.
    if (!(await appendAvatarToFormData(formData, values.avatar, editTarget.userId))) {
      setFormError(t('memberProfile.photo.saveError'));
      return;
    }
    for (const id of values.interestIds) formData.append('interestIds', id);
    formData.append('company', values.company);
    formData.append('role', values.role);
    for (const industry of values.industries) formData.append('industries', industry);
    if (values.industryCustom) formData.append('industryCustom', values.industryCustom);

    if (editTarget.userId) formData.append('targetUserId', editTarget.userId);
    const result = await saveHeroSection(formData);
    if (!result.ok) {
      setFormError(applyActionFailure(form, result.error, event));
      return;
    }

    // `reset(values)` rebases the form so `formState.isDirty` reads clean right after a save.
    // "Save & Next" then navigates to the next section (`nextHref`) — see `useCabinetSaved`'s own
    // doc comment for why this no longer just stays put.
    form.reset(values);
    notifySaved(nextHref);
  }, revealOnInvalid);

  return (
    <Form {...form}>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4 md:gap-6">
        <FormErrorAlert messages={formError} />

        <div className="flex flex-col gap-3 md:gap-4">
          {/* First field in the section, above First name (Figma `613:4445` — the dropzone sits
              at y=0 of the form). This is the one place the cabinet deviates from the wizard's
              field order, which puts the photo after "About"; the mock is explicit here. */}
          <FormField
            control={form.control}
            name="avatar"
            render={({ field, fieldState }) => (
              <FormItem>
                {/* No `FormLabel`, no `FieldHint` and no `FormMessage`: the dropzone carries its
                    own headline, requirements line AND error state, exactly as the mock draws
                    them — a separate message below would duplicate what the box already says. */}
                <AvatarUpload
                  file={field.value ?? null}
                  onFileChange={(file) => field.onChange(file)}
                  triggerLabel={t('memberProfile.photo.uploadTitle')}
                  replaceLabel={t('memberProfile.photo.replace')}
                  hint={t('memberProfile.photo.requirements')}
                  uploadedLabel={t('memberProfile.photo.uploaded')}
                  error={fieldState.error?.message}
                  initialAvatarUrl={initialAvatarUrl}
                />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="fullName"
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  <span className="inline-flex items-center gap-1">
                    {/* `signUp.fullName` IS the first-name label — the key predates the
                        first/second split (`profiles.full_name` holds only the first name). */}
                    {t('signUp.fullName')} <span className="text-primary">*</span>
                  </span>
                </FormLabel>
                <FormControl>
                  <Input type="text" autoComplete="given-name" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="lastName"
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  <span className="inline-flex items-center gap-1">
                    {t('signUp.lastName')} <span className="text-primary">*</span>
                  </span>
                </FormLabel>
                <FormControl>
                  <Input type="text" autoComplete="family-name" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="username"
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  <span className="inline-flex items-center gap-1">
                    {tCabinet('nickname')} <span className="text-primary">*</span>
                  </span>
                </FormLabel>
                <FormControl>
                  <Input
                    type="text"
                    autoComplete="username"
                    placeholder={t('signUp.usernamePlaceholder')}
                    {...field}
                  />
                </FormControl>
                {/* Changing this changes the profile's public URL; links already shared point at
                    the old one and will 404 (no alias table in MVP), so the cost is stated up
                    front rather than discovered later. */}
                <FieldHint>{tCabinet('nicknameHint')}</FieldHint>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="countryCode"
            render={({ field, fieldState }) => (
              <FormItem>
                <FormLabel>
                  <span className="inline-flex items-center gap-1">
                    {t('memberProfile.country.label')} <span className="text-primary">*</span>
                  </span>
                </FormLabel>
                <Combobox
                  value={field.value}
                  onChange={(next) => {
                    field.onChange(next);
                    // The country changing is an EVENT that invalidates the city, and the city
                    // is owned here — so it's cleared here rather than in an effect inside
                    // `CityCombobox` (which is additionally keyed on the country below).
                    if (next !== field.value) {
                      setSelectedCity(null);
                      form.setValue('cityGeonameId', '', { shouldValidate: false });
                    }
                  }}
                  options={countryOptions}
                  placeholder={t('memberProfile.country.placeholder')}
                  searchPlaceholder={t('memberProfile.country.searchPlaceholder')}
                  emptyLabel={t('memberProfile.country.empty')}
                  invalid={!!fieldState.error}
                  searchable
                />
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="cityGeonameId"
            render={({ field, fieldState }) => (
              <FormItem>
                <FormLabel>
                  <span className="inline-flex items-center gap-1">
                    {t('memberProfile.city.label')} <span className="text-primary">*</span>
                  </span>
                </FormLabel>
                <CityCombobox
                  key={countryCodeValue}
                  countryCode={countryCodeValue}
                  value={selectedCity}
                  onChange={(city) => {
                    setSelectedCity(city);
                    field.onChange(city ? String(city.geonameId) : '');
                  }}
                  placeholder={t('memberProfile.city.placeholder')}
                  searchPlaceholder={t('memberProfile.city.searchPlaceholder')}
                  emptyLabel={t('memberProfile.city.empty')}
                  loadingLabel={t('memberProfile.city.loading')}
                  disabledLabel={t('memberProfile.city.pickCountryFirst')}
                  invalid={!!fieldState.error}
                />
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="languages"
            render={({ field, fieldState }) => (
              <FormItem>
                <FormLabel>
                  <span className="inline-flex items-center gap-1">
                    {t('memberProfile.languages.label')} <span className="text-primary">*</span>
                  </span>
                </FormLabel>
                <LanguagesMultiSelect
                  value={field.value}
                  onChange={field.onChange}
                  options={languageOptions}
                  placeholder={t('memberProfile.languages.placeholder')}
                  searchPlaceholder={t('memberProfile.languages.searchPlaceholder')}
                  emptyLabel={t('memberProfile.languages.empty')}
                  removeLabel={(label) => t('memberProfile.languages.remove', { label })}
                  invalid={!!fieldState.error}
                  searchable
                />
                <FieldHint>{t('memberProfile.languages.hint')}</FieldHint>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="bio"
            render={({ field }) => (
              <FormItem>
                <div className="flex items-center justify-between gap-2">
                  <FormLabel>
                    <span className="inline-flex items-center gap-1">
                      {t('memberProfile.bio.label')} <span className="text-primary">*</span>
                    </span>
                  </FormLabel>
                  <span className="text-tiny text-muted-foreground">
                    {t('memberProfile.bio.charCount', {
                      count: bioValue.length,
                      max: MAX_BIO_LENGTH,
                    })}
                  </span>
                </div>
                <FormControl>
                  <Textarea
                    className="min-h-[130px]"
                    maxLength={MAX_BIO_LENGTH}
                    placeholder={t('memberProfile.bio.placeholder')}
                    {...field}
                  />
                </FormControl>
                <FieldHint>{t('memberProfile.bio.hint')}</FieldHint>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="about"
            render={({ field }) => (
              <FormItem>
                <div className="flex items-center justify-between gap-2">
                  <FormLabel>{t('memberProfile.about.label')}</FormLabel>
                  <span className="text-tiny text-muted-foreground">
                    {t('memberProfile.bio.charCount', {
                      count: aboutValue.length,
                      max: MAX_ABOUT_LENGTH,
                    })}
                  </span>
                </div>
                <FormControl>
                  <Textarea
                    className="min-h-[130px]"
                    maxLength={MAX_ABOUT_LENGTH}
                    placeholder={t('memberProfile.about.placeholder')}
                    {...field}
                    value={field.value ?? ''}
                  />
                </FormControl>
                <FieldHint>{t('memberProfile.about.hint')}</FieldHint>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="interestIds"
            render={({ field }) => (
              <FormItem>
                <FormLabel variant="boldSpacing" className="mb-1">
                  {t('memberProfile.interests.title')}
                </FormLabel>
                <InterestsPicker
                  value={field.value}
                  onChange={field.onChange}
                  allCategoryLabel={t('memberProfile.interests.all')}
                />
                <FieldHint>{t('memberProfile.interests.hint')}</FieldHint>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="company"
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  <span className="inline-flex items-center gap-1">
                    {t('buildProfile.company.label')} <span className="text-primary">*</span>
                  </span>
                </FormLabel>
                <FormControl>
                  <Input
                    type="text"
                    autoComplete="organization"
                    placeholder={t('buildProfile.company.placeholder')}
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="role"
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  <span className="inline-flex items-center gap-1">
                    {t('buildProfile.role.label')} <span className="text-primary">*</span>
                  </span>
                </FormLabel>
                <FormControl>
                  <Input
                    type="text"
                    autoComplete="organization-title"
                    placeholder={t('buildProfile.role.placeholder')}
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="industries"
            render={({ field, fieldState }) => (
              <FormItem>
                <div className="flex items-center justify-between gap-2">
                  <FormLabel>
                    <span className="inline-flex items-center gap-1">
                      {t('buildProfile.industries.label')} <span className="text-primary">*</span>
                    </span>
                  </FormLabel>
                  <span className="text-tiny text-muted-foreground">
                    {t('buildProfile.industries.counter', {
                      count: field.value.length,
                      max: MAX_INDUSTRIES,
                    })}
                  </span>
                </div>
                <LanguagesMultiSelect
                  value={field.value}
                  onChange={(next) => {
                    field.onChange(next);
                    if (!next.includes(OTHER_INDUSTRY_VALUE)) {
                      form.setValue('industryCustom', '', { shouldValidate: true });
                    }
                  }}
                  options={industryOptions}
                  max={MAX_INDUSTRIES}
                  placeholder={t('buildProfile.industries.placeholder')}
                  searchPlaceholder={t('buildProfile.industries.searchPlaceholder')}
                  emptyLabel={t('buildProfile.industries.empty')}
                  removeLabel={(label) => t('buildProfile.industries.remove', { label })}
                  invalid={!!fieldState.error}
                  searchable
                />
                <FieldHint>{t('buildProfile.industries.hint')}</FieldHint>
                <FormMessage />
              </FormItem>
            )}
          />

          {hasOtherIndustry && (
            <FormField
              control={form.control}
              name="industryCustom"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    <span className="inline-flex items-center gap-1">
                      {t('buildProfile.industries.other.label')}{' '}
                      <span className="text-primary">*</span>
                    </span>
                  </FormLabel>
                  <FormControl>
                    <Input
                      type="text"
                      maxLength={MAX_INDUSTRY_CUSTOM_LENGTH}
                      placeholder={t('buildProfile.industries.other.placeholder')}
                      {...field}
                      value={field.value ?? ''}
                    />
                  </FormControl>
                  <FieldHint>{t('buildProfile.industries.other.hint')}</FieldHint>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}
        </div>

        <StepActions
          editMode
          isSubmitting={form.formState.isSubmitting}
          onCancel={() => router.push(editTarget.sectionsHref)}
        />
      </form>
    </Form>
  );
}
