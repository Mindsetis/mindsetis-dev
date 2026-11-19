'use client';

import { Save } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';

import { saveSiteLinks } from '@/app/[locale]/(app)/admin/home/actions';
import { ADMIN_FIELD, ADMIN_PANEL } from '@/components/admin/ui';
import { useSectionDirtyGuard } from '@/components/dashboard/unsaved-changes';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/sonner';
import { useRouter } from '@/i18n/navigation';
import { SOCIAL_LINK_KEYS } from '@/lib/home-content/catalog';
import { cn } from '@/lib/utils';

type Key = (typeof SOCIAL_LINK_KEYS)[number];

/** Footer social links (admin → Home page → Footer links). Empty = the built-in link. */
export function SiteLinksForm({
  values,
  builtIn,
}: {
  values: Record<Key, string>;
  builtIn: Record<Key, string>;
}) {
  const t = useTranslations('admin.home');
  const router = useRouter();
  const [state, setState] = useState(values);
  const [baseline, setBaseline] = useState(JSON.stringify(values));
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [isPending, startTransition] = useTransition();
  const dirty = JSON.stringify(state) !== baseline;
  useSectionDirtyGuard(dirty);

  const onSave = () =>
    startTransition(async () => {
      setErrors({});
      const result = await saveSiteLinks(state);
      if (result.ok) {
        toast.success(t('editor.saved'));
        setBaseline(JSON.stringify(state));
        router.refresh();
      } else {
        setErrors(result.error.fieldErrors ?? {});
        toast.error(result.error.message || t('editor.fixErrors'));
      }
    });

  return (
    <section className={cn(ADMIN_PANEL, 'flex flex-col gap-5 p-5 sm:p-6')}>
      <p className="text-sm text-muted-foreground">{t('links.description')}</p>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {SOCIAL_LINK_KEYS.map((key) => (
          <label key={key} className="flex flex-col gap-1.5">
            <span className="text-[11px] font-bold tracking-[0.12em] text-muted-foreground uppercase">
              {t(`links.${key}`)}
            </span>
            <input
              type="url"
              value={state[key]}
              placeholder={builtIn[key]}
              onChange={(event) => setState((s) => ({ ...s, [key]: event.target.value }))}
              aria-invalid={Boolean(errors[key])}
              className={cn(ADMIN_FIELD, errors[key] && 'border-error')}
            />
            {errors[key] ? <span className="text-xs text-error">{errors[key][0]}</span> : null}
          </label>
        ))}
      </div>
      <Button
        type="button"
        size="sm"
        className="h-11 w-fit px-5 text-sm"
        onClick={onSave}
        disabled={isPending || !dirty}
      >
        <Save aria-hidden="true" />
        {t('editor.save')}
      </Button>
    </section>
  );
}
