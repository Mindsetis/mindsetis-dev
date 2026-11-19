import { NextResponse } from 'next/server';

import { listExportRows } from '@/lib/admin/queries';
import { firstParams } from '@/lib/admin/search';
import { ActionError } from '@/lib/api/errors';
import { requireStaff } from '@/lib/auth/guards';
import { contactListSchema } from '@/lib/validation/admin';

export const runtime = 'nodejs';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * Export of a back-office list (admin panel step 1, 14.11.2026; Excel added 19.11.2026): leads,
 * newsletter, waitlist, ambassador applications, catalog requests. `?format=xlsx` is a real Excel
 * workbook, `?format=csv` (the default) a UTF-8 CSV. The list's search / filter params
 * (`q`, `status`, `type`, ...) are honoured, so the file holds what the page showed (all pages,
 * up to 5000 rows). Admins only — `requireStaff('admin')` here, and the reads themselves run
 * through the caller's session, so RLS (`is_staff`) applies as well.
 *
 * The rows hold text typed by the public, so nothing may run as a formula:
 * - CSV: any cell starting with `= + - @` (or a tab/CR/LF) gets a leading apostrophe;
 * - Excel: every cell is written as a plain string (never a formula object).
 */
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r\n]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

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
  signed_up_at: { title: 'Account created (UTC)', width: 22 },
};

/** Columns written as real Excel dates. */
const DATE_COLUMNS = new Set(['created_at', 'signed_up_at']);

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
  try {
    await requireStaff('admin');
  } catch (error) {
    const status = error instanceof ActionError && error.code === 'unauthenticated' ? 401 : 403;
    return new NextResponse('Forbidden', { status });
  }

  const parsed = contactListSchema.safeParse((await params).list);
  if (!parsed.success) return new NextResponse('Not found', { status: 404 });

  const query = firstParams(Object.fromEntries(new URL(request.url).searchParams));
  const { columns, rows } = await listExportRows(parsed.data, query);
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
