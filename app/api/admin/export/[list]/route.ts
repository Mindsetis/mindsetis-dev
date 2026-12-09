import { NextResponse } from 'next/server';

import { type StaffPermission } from '@/lib/admin/permissions';
import { listExportRows } from '@/lib/admin/queries';
import { firstParams } from '@/lib/admin/search';
import { listSessionExportRows } from '@/lib/admin/sessions-queries';
import { ActionError } from '@/lib/api/errors';
import { requireStaffPermission } from '@/lib/auth/guards';
import { type ContactList, contactListSchema } from '@/lib/validation/admin';

export const runtime = 'nodejs';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * Export of a back-office list (admin panel step 1, 14.11.2026; Excel added 19.11.2026): leads,
 * newsletter, waitlist, ambassador applications, catalog requests. `?format=xlsx` is a real Excel
 * workbook, `?format=csv` (the default) a UTF-8 CSV. The list's search / filter params
 * (`q`, `status`, `type`, ...) are honoured, so the file holds what the page showed (all pages,
 * up to 5000 rows). Team roles (09.12.2026): every export needs `users.export` (admin, manager)
 * AND the permission of the list's own page (see `LIST_PERMISSION`) — an export is the whole list
 * with e-mails in one file, so it is never wider than what the person can open. The reads
 * themselves run through the caller's session, so RLS (`staff_can`) applies as well.
 *
 * The rows hold text typed by the public, so nothing may run as a formula:
 * - CSV: any cell starting with `= + - @` (or a tab/CR/LF) gets a leading apostrophe;
 * - Excel: every cell is written as a plain string (never a formula object).
 */
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r\n]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** The permission that opens each list's page; the export needs it on top of `users.export`. */
const LIST_PERMISSION: Record<ContactList, StaffPermission> = {
  leads: 'contacts.view',
  newsletter: 'contacts.view',
  waitlist: 'contacts.view',
  ambassadors: 'requests.manage',
  requests: 'requests.manage',
  sessions: 'sessions.view',
  reviews: 'sessions.view',
};

/** Header labels and widths of the Excel sheet; unknown columns fall back to a Title-cased key. */
const COLUMN_LOOK: Record<string, { title: string; width: number; wrap?: boolean }> = {
  email: { title: 'Email', width: 34 },
  registered: { title: 'Registered', width: 12 },
  locale: { title: 'Language', width: 10 },
  first_name: { title: 'First name', width: 18 },
  last_name: { title: 'Last name', width: 18 },
  social_link: { title: 'Social link', width: 36 },
  social_profile: { title: 'LinkedIn / Instagram', width: 36 },
  catalog_view: { title: 'Catalog view', width: 28 },
  request: { title: 'Request', width: 70, wrap: true },
  status: { title: 'Status', width: 22, wrap: true },
  applicant_type: { title: 'Applicant', width: 14 },
  event_experience: { title: 'Events and moderation experience', width: 60, wrap: true },
  communities: { title: 'Business clubs and communities', width: 60, wrap: true },
  communities_feedback: { title: 'What worked, what they would change', width: 60, wrap: true },
  created_at: { title: 'Date (UTC)', width: 20 },
  starts_at: { title: 'Starts (UTC)', width: 20 },
  mindsetter: { title: 'Mindsetter', width: 26 },
  mindsetter_email: { title: 'Mindsetter email', width: 32 },
  booker: { title: 'Booker', width: 26 },
  booker_email: { title: 'Booker email', width: 32 },
  duration_min: { title: 'Minutes', width: 10 },
  topic: { title: 'Topic', width: 40, wrap: true },
  open_reports: { title: 'Open reports', width: 14 },
  review_rating: { title: 'Review stars', width: 13 },
  rating: { title: 'Stars', width: 8 },
  review: { title: 'Review', width: 70, wrap: true },
  visibility: { title: 'Visibility', width: 12 },
  hidden_reason: { title: 'Hidden reason', width: 40, wrap: true },
  author: { title: 'Author', width: 26 },
  author_email: { title: 'Author email', width: 32 },
  signed_up_at: { title: 'Account created (UTC)', width: 22 },
};

/** Columns written as real Excel dates. */
const DATE_COLUMNS = new Set(['created_at', 'signed_up_at', 'starts_at']);

function titleCase(key: string): string {
  const text = key.replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

async function xlsxBody(columns: string[], rows: Record<string, string>[]): Promise<Blob> {
  // Loaded here only: the library is big and only this route needs it.
  const ExcelJS = (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Mindsetis';
  workbook.created = new Date();
  const sheet = workbook.addWorksheet('Export', { views: [{ state: 'frozen', ySplit: 1 }] });

  sheet.columns = columns.map((key) => {
    const look = COLUMN_LOOK[key];
    return { key, header: look?.title ?? titleCase(key), width: look?.width ?? 24 };
  });

  for (const row of rows) {
    const added = sheet.addRow(
      Object.fromEntries(
        columns.map((key) => {
          const value = row[key] ?? '';
          // Dates become real Excel dates; everything else stays a string (never a formula).
          if (DATE_COLUMNS.has(key) && value) {
            const date = new Date(value);
            return [key, Number.isNaN(date.getTime()) ? value : date];
          }
          return [key, value];
        }),
      ),
    );
    added.alignment = { vertical: 'top' };
  }

  columns.forEach((key, index) => {
    const column = sheet.getColumn(index + 1);
    if (DATE_COLUMNS.has(key)) column.numFmt = 'yyyy-mm-dd hh:mm';
    if (COLUMN_LOOK[key]?.wrap) column.alignment = { vertical: 'top', wrapText: true };
  });

  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2A44' } };
  header.alignment = { vertical: 'middle', wrapText: true };
  header.height = 24;
  if (columns.length > 0) {
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], { type: XLSX_TYPE });
}

export async function GET(request: Request, { params }: { params: Promise<{ list: string }> }) {
  const parsed = contactListSchema.safeParse((await params).list);
  if (!parsed.success) return new NextResponse('Not found', { status: 404 });

  try {
    await requireStaffPermission('users.export');
    await requireStaffPermission(LIST_PERMISSION[parsed.data]);
  } catch (error) {
    const status = error instanceof ActionError && error.code === 'unauthenticated' ? 401 : 403;
    return new NextResponse('Forbidden', { status });
  }

  const query = firstParams(Object.fromEntries(new URL(request.url).searchParams));
  const { columns, rows } =
    parsed.data === 'sessions' || parsed.data === 'reviews'
      ? await listSessionExportRows(parsed.data, query)
      : await listExportRows(parsed.data, query);
  const date = new Date().toISOString().slice(0, 10);
  const base = `mindsetis-${parsed.data}-${date}`;

  if (query.format === 'xlsx') {
    return new NextResponse(await xlsxBody(columns, rows), {
      status: 200,
      headers: {
        'Content-Type': XLSX_TYPE,
        'Content-Disposition': `attachment; filename="${base}.xlsx"`,
        'Cache-Control': 'no-store',
      },
    });
  }

  const lines = [
    columns.map(csvCell).join(','),
    ...rows.map((row) => columns.map((column) => csvCell(row[column] ?? '')).join(',')),
  ];
  // BOM so Excel opens UTF-8 names (Cyrillic, accents) correctly.
  const CRLF = String.fromCharCode(13, 10);
  const body = String.fromCharCode(0xfeff) + lines.join(CRLF) + CRLF;

  return new NextResponse(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${base}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}
