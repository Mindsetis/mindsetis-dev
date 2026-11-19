'use client';

import { useTranslations } from 'next-intl';
import { useTransition } from 'react';

import { setAmbassadorStatus } from '@/app/[locale]/(app)/admin/actions';
import { ADMIN_FIELD } from '@/components/admin/ui';
import { toast } from '@/components/ui/sonner';
import { useRouter } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { AMBASSADOR_STATUSES, type AmbassadorStatus } from '@/lib/validation/admin';

/** Status of one ambassador application; saves on change and logs it. No email is sent. */
export function AmbassadorStatusSelect({
  applicationId,
  status,
}: {
  applicationId: string;
  status: AmbassadorStatus;
}) {
  const t = useTranslations('admin.ambassadors');
  const tErrors = useTranslations('admin.errors');
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  return (
    <label className="flex shrink-0 items-center gap-2 text-[11px] font-bold tracking-[0.12em] text-muted-foreground uppercase">
      {t('statusLabel')}
      <select
        defaultValue={status}
        disabled={isPending}
        onChange={(event) => {
          const next = event.target.value as AmbassadorStatus;
          startTransition(async () => {
            const result = await setAmbassadorStatus({ applicationId, status: next });
            if (result.ok) {
              toast.success(t('saved'));
              router.refresh();
            } else {
              toast.error(result.error.message || tErrors('generic'));
            }
          });
        }}
        className={cn(ADMIN_FIELD, 'h-10 w-auto min-w-[150px] disabled:opacity-60')}
      >
        {AMBASSADOR_STATUSES.map((value) => (
          <option key={value} value={value}>
            {t(`status.${value}`)}
          </option>
        ))}
      </select>
    </label>
  );
}
