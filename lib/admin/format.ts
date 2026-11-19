/**
 * Admin panel date formatting. Rendered on the server in UTC (the page says so) — a viewer-local
 * time zone would need client rendering, and a mismatch between server and browser output.
 */
export function formatAdminDate(iso: string | null | undefined, locale: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(date);
}

/** "Anastasiia Kondratska" / "@username" fallback for a list row. */
export function adminDisplayName(row: {
  full_name: string | null;
  last_name: string | null;
  username: string | null;
}): string {
  const full = [row.full_name, row.last_name].filter(Boolean).join(' ').trim();
  return full || (row.username ? `@${row.username}` : '—');
}

/** `staff_audit_log.action` ("user.verify") → dictionary key ("user_verify"). */
export function auditActionKey(action: string): string {
  return action.replace(/\./g, '_');
}
