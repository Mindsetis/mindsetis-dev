'use client';

import { ADMIN_FIELD } from '@/components/admin/ui';
import { cn } from '@/lib/utils';
import { ADMIN_PER_PAGE_OPTIONS } from '@/lib/validation/admin';

/**
 * The pager's "per page" select. A plain GET form (the hidden inputs keep the current filters);
 * the only client code is submitting on change — without JS the Apply button next to it works.
 */
export function AdminPerPageSelect({
  perPage,
  label,
  applyLabel,
  className,
}: {
  perPage: number;
  label: string;
  applyLabel: string;
  className?: string;
}) {
  return (
    <>
      <label className="flex items-center gap-2 text-sm text-muted-foreground">
        {label}
        <select
          name="perPage"
          defaultValue={String(perPage)}
          onChange={(event) => event.currentTarget.form?.requestSubmit()}
          className={cn(ADMIN_FIELD, 'h-10 w-auto min-w-20', className)}
        >
          {ADMIN_PER_PAGE_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>
      <noscript>
        <button type="submit" className="text-sm text-primary underline">
          {applyLabel}
        </button>
      </noscript>
    </>
  );
}
