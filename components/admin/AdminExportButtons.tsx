import { Download, FileSpreadsheet } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { Button } from '@/components/ui/button';
import { adminHref } from '@/lib/admin/search';
import type { ContactList } from '@/lib/validation/admin';

/**
 * "Export to Excel" (primary) + a smaller "CSV" link. They are file downloads from a Route
 * Handler, so plain `<a download>` (a `Link` would try a client navigation and prefetch). The
 * list's current search / filters ride along in the query string (no page / perPage: the file
 * holds every match, up to 5000 rows).
 */
export async function AdminExportButtons({
  list,
  params,
}: {
  list: ContactList;
  params: Record<string, string | undefined>;
}) {
  const t = await getTranslations('admin.list');
  const path = `/api/admin/export/${list}`;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button asChild size="sm" className="h-10 px-4 text-sm">
        <a href={adminHref(path, { ...params, format: 'xlsx' })} download>
          <FileSpreadsheet aria-hidden="true" />
          {t('exportExcel')}
        </a>
      </Button>
      <Button asChild variant="outline" size="sm" className="h-9 px-3 text-xs">
        <a href={adminHref(path, { ...params, format: 'csv' })} download>
          <Download aria-hidden="true" />
          {t('exportCsv')}
        </a>
      </Button>
    </div>
  );
}
