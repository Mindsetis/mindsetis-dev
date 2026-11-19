'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  type Control,
  useFieldArray,
  useForm,
  type UseFormReturn,
  useWatch,
} from 'react-hook-form';

import { saveFckupsSection } from '@/app/[locale]/(app)/dashboard/profile/actions';
import { saveFckups } from '@/app/[locale]/(app)/mindsetter-onboarding/actions';
import { applyActionFailure } from '@/components/auth/applyFieldErrors';
import { targetFields, useProfileEditTarget } from '@/components/dashboard/profile-edit-target';
import { useSectionDirtyGuard } from '@/components/dashboard/unsaved-changes';
import { useCabinetSaved } from '@/components/dashboard/use-cabinet-saved';
import { CollapsibleCard, DeleteIcon } from '@/components/mindsetter-onboarding/CollapsibleCard';
import { SortableList } from '@/components/mindsetter-onboarding/SortableList';
import { StepActions } from '@/components/mindsetter-onboarding/StepActions';
import { Button } from '@/components/ui/button';
import {
  Form,
  FormArrayMessage,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { type FormBanner, FormErrorAlert } from '@/components/ui/form-error-alert';
import { revealOnInvalid } from '@/components/ui/form-errors';
import { Textarea } from '@/components/ui/textarea';
import { useRouter } from '@/i18n/navigation';
import {
  type Fckup,
  fckupsCabinetSchema,
  type FckupsStepInput,
  fckupsStepSchema,
  MAX_FCKUP_STORY_LENGTH,
  MAX_FCKUPS,
} from '@/lib/validation/mindsetter';

type FckupsFormProps = {
  /** Cabinet section-editor mode: swaps "Save & Continue" for "Cancel" + "Save changes".
   * Omitted everywhere in the onboarding wizard, whose behavior is unchanged. */
  editMode?: boolean;
  /** Already-saved f*ckups, when the caller revisits this block. */
  initialFckups?: Fckup[];
  /** Where "Save and continue" navigates once saved (`nextBlockHref`). */
  nextHref: string;
};

const EMPTY_FCKUP: Fckup = { story: '' };

type FckupCardProps = {
  control: Control<FckupsStepInput>;
  index: number;
  onRemove?: () => void;
  /** Sortable id (the `useFieldArray` field id) + whether this card can be reordered — the parent
   * wraps the list in `SortableList`; see `CollapsibleCard`. */
  id: string;
  draggable: boolean;
};

/** One "F*ckup N" card — a single Story field (auto-grow, 200-char counter). Wrapped in
 * `CollapsibleCard` (stage 1.9 "collapse-on-blur") — collapses once the story is filled AND the
 * caller clicks outside it; the collapsed summary shows a truncated 2-line preview of the story
 * (there's no separate title field here, unlike Wins/Numbers). */
function FckupCard({ control, index, onRemove, id, draggable }: FckupCardProps) {
  const t = useTranslations('mindsetterOnboarding');

  const storyValue = useWatch({ control, name: `fckups.${index}.story` }) ?? '';
  const isFilled = storyValue.trim().length > 0;

  return (
    <CollapsibleCard
      isFilled={isFilled}
      title={
        <span className="text-tiny font-bold tracking-[0.3em] text-muted-foreground uppercase">
          {t('blocks.fckups.cardTitle', { index: index + 1 })}
        </span>
      }
      onDelete={onRemove}
      deleteLabel={t('blocks.fckups.removeFckup')}
      editLabel={t('common.edit')}
      reorderLabel={t('common.reorder')}
      id={id}
      draggable={draggable}
      errorPath={`fckups.${index}`}
      collapsedSummary={
        <div className="flex flex-col gap-1">
          <p className="line-clamp-2 text-tiny text-[#a5a5a5]">{storyValue}</p>
        </div>
      }
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-tiny font-bold tracking-[0.3em] text-muted-foreground uppercase">
          {t('blocks.fckups.cardTitle', { index: index + 1 })}
        </span>
        {onRemove ? (
          <button
            type="button"
            onClick={onRemove}
            aria-label={t('blocks.fckups.removeFckup')}
            className="cursor-pointer"
          >
            <DeleteIcon />
          </button>
        ) : null}
      </div>

      <FormField
        control={control}
        name={`fckups.${index}.story`}
        render={({ field }) => (
          <FormItem>
            <div className="flex items-center justify-between gap-2">
              <FormLabel>
                <span className="inline-flex items-center gap-1">
                  {t('blocks.fckups.storyLabel')} <span className="text-primary">*</span>
                </span>
              </FormLabel>
              <span className="text-tiny text-muted-foreground">
                {t('common.charCount', { count: storyValue.length, max: MAX_FCKUP_STORY_LENGTH })}
              </span>
            </div>
            <FormControl>
              <Textarea
                autoGrow
                maxLength={MAX_FCKUP_STORY_LENGTH}
                placeholder={t('blocks.fckups.storyPlaceholder', { max: MAX_FCKUP_STORY_LENGTH })}
                {...field}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    </CollapsibleCard>
  );
}

/** Optional block "My F*ckUp(s)" (onboarding doc section 7). Mirrors `HelpForm.tsx`'s
 * `useFieldArray` structure; the add-button copy is "Add f*ckup" — the design mockup wrongly
 * says "Add stage" here, fixed per the onboarding doc's E.4 silent-fix list. */
export function FckupsForm({ initialFckups, nextHref, editMode }: FckupsFormProps) {
  const t = useTranslations('mindsetterOnboarding');
  const router = useRouter();
  const notifySaved = useCabinetSaved();
  const editTarget = useProfileEditTarget();
  const [formError, setFormError] = useState<FormBanner>(null);

  const form: UseFormReturn<FckupsStepInput> = useForm<FckupsStepInput>({
    // Cabinet mode relaxes the wizard's "at least one" rule so this optional section can be saved
    // EMPTY — that empty save is how it gets cleared again. It also starts with zero rows when
    // nothing is saved yet (the wizard seeds one blank row, which here would force the caller to
    // fill something just to close the section). See the cabinet schema's own doc comment.
    // `revealOnInvalid` focuses the first error in page order; RHF's own focus would fight it.
    shouldFocusError: false,
    resolver: zodResolver(editMode ? fckupsCabinetSchema : fckupsStepSchema),
    mode: 'onChange',
    defaultValues: {
      fckups: initialFckups?.length ? initialFckups : editMode ? [] : [EMPTY_FCKUP],
    },
  });

  const { fields, append, remove, move } = useFieldArray({ control: form.control, name: 'fckups' });

  // Reported up to the shared "unsaved changes" guard (Release-1 C-continuation, 2026-09-19) in
  // both modes: since 2026-09-29 the wizard has a bottom "Back" of its own, which should ask
  // before dropping an edited step just like the cabinet's (see that hook's own doc comment).
  useSectionDirtyGuard(form.formState.isDirty);

  const onSubmit = form.handleSubmit(async (values, event) => {
    setFormError(null);

    const result = editMode
      ? await saveFckupsSection({ ...values, ...targetFields(editTarget) })
      : await saveFckups(values);
    if (!result.ok) {
      setFormError(applyActionFailure(form, result.error, event));
      return;
    }

    if (editMode) {
      form.reset(values);
      notifySaved(nextHref);
      return;
    }

    router.push(nextHref);
  }, revealOnInvalid);

  return (
    <Form {...form}>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4 md:gap-6">
        <FormErrorAlert messages={formError} />

        <SortableList ids={fields.map((field) => field.id)} onReorder={move}>
          <div className="flex flex-col gap-3 md:gap-4">
            {fields.map((field, index) => (
              <FckupCard
                key={field.id}
                id={field.id}
                control={form.control}
                index={index}
                // Cabinet mode can delete down to zero rows (that's how the section is
                // cleared); the wizard keeps its last row undeletable, since it requires one.
                onRemove={editMode || fields.length > 1 ? () => remove(index) : undefined}
                draggable={fields.length > 1}
              />
            ))}
          </div>
        </SortableList>

        <FormArrayMessage name="fckups" />

        {fields.length < MAX_FCKUPS ? (
          <Button type="button" variant="outline" size="lg" onClick={() => append(EMPTY_FCKUP)}>
            <Plus className="size-4" aria-hidden="true" />
            {t('blocks.fckups.addFckup')}
          </Button>
        ) : null}

        <StepActions
          onCancel={() => router.push(editTarget.sectionsHref)}
          editMode={editMode}
          isSubmitting={form.formState.isSubmitting}
          className={fields.length < MAX_FCKUPS ? 'mt-[-4px] md:mt-[-8px]' : undefined}
        />
      </form>
    </Form>
  );
}
