import { getTranslations } from 'next-intl/server';

import {
  ADMIN_PANEL,
  ADMIN_TABLE_WRAP,
  ADMIN_TD,
  ADMIN_TH,
  ADMIN_THEAD,
  ADMIN_TR,
  type PillTone,
  StatusPill,
} from '@/components/admin/ui';
import { Link } from '@/i18n/navigation';
import { auditActionKey, formatAdminDate } from '@/lib/admin/format';
import { sectionsOfEditedColumns } from '@/lib/admin/profile-edit';
import type { AdminAuditEntry } from '@/lib/admin/queries';

/** Colour of an activity row by what kind of change it was. */
function toneFor(action: string): PillTone {
  if (/block$|industry_reject$|unverify$|unpublish$|photo_require$|catalog_reject$/.test(action)) {
    return action.endsWith('.block') ||
      action.endsWith('industry_reject') ||
      action.endsWith('catalog_reject')
      ? 'danger'
      : 'muted';
  }
  if (action.includes('admin_') || action.includes('role_')) return 'accent';
  if (
    action.endsWith('.verify') ||
    action.endsWith('industry_approve') ||
    action.endsWith('catalog_approve')
  ) {
    return 'success';
  }
  if (action.startsWith('ambassador') || action.startsWith('catalog_request')) return 'warning';
  return 'info';
}

/** Activity rows, shared by the overview, a user's card and the full log. */
export async function AuditList({
  entries,
  locale,
  showTarget = true,
}: {
  entries: AdminAuditEntry[];
  locale: string;
  showTarget?: boolean;
}) {
  const t = await getTranslations('admin.audit');
  const tProfile = await getTranslations('dashboard.profile');
  const tHome = await getTranslations('admin.home');
  if (entries.length === 0) {
    return <p className={`${ADMIN_PANEL} p-6 text-sm text-muted-foreground`}>{t('empty')}</p>;
  }
  return (
    <div className={ADMIN_TABLE_WRAP}>
      <table className="w-full min-w-[640px] text-sm">
        <thead className={ADMIN_THEAD}>
          <tr>
            <th className={ADMIN_TH}>{t('columns.when')}</th>
            <th className={ADMIN_TH}>{t('columns.action')}</th>
            <th className={ADMIN_TH}>{t('columns.who')}</th>
            {showTarget ? <th className={ADMIN_TH}>{t('columns.target')}</th> : null}
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => {
            const key = auditActionKey(entry.action);
            const label = t.has(`actions.${key}`) ? t(`actions.${key}`) : t('actions.unknown');
            const editedSections =
              entry.action === 'user.profile_edit'
                ? sectionsOfEditedColumns(entry.details.fields)
                    .map((section) => tProfile(`sections.${section}.title`))
                    .join(', ')
                : null;
            // A nickname change keeps the old and new value (it is the public URL).
            const nick = entry.details.username as { from?: unknown; to?: unknown } | undefined;
            const nickChange =
              nick && typeof nick.from === 'string' && typeof nick.to === 'string'
                ? ` (@${nick.from} → @${nick.to})`
                : '';
            // Home page edits name the block (`target_ref`, e.g. `hero` → "Hero").
            const isHomeEdit = entry.action === 'home.edit';
            const homeBlock =
              isHomeEdit && entry.targetRef && tHome.has(`blocks.${entry.targetRef}`)
                ? tHome(`blocks.${entry.targetRef}` as 'blocks.hero')
                : null;
            // Role changes name the new role; a catalog rejection shows its note.
            const toRole = typeof entry.details.to_role === 'string' ? entry.details.to_role : null;
            const note =
              entry.action === 'user.catalog_reject' && typeof entry.details.note === 'string'
                ? entry.details.note
                : null;
            const status =
              typeof entry.details.status === 'string'
                ? entry.details.status
                : editedSections
                  ? editedSections + nickChange
                  : (toRole ?? note ?? homeBlock);
            const email = typeof entry.details.email === 'string' ? entry.details.email : null;
            return (
              <tr key={entry.id} className={ADMIN_TR}>
                <td className={`${ADMIN_TD} whitespace-nowrap text-muted-foreground`}>
                  {formatAdminDate(entry.createdAt, locale)}
                </td>
                <td className={ADMIN_TD}>
                  <span className="flex flex-wrap items-center gap-2">
                    <StatusPill tone={toneFor(entry.action)}>{label}</StatusPill>
                    {status ? (
                      <span className="text-xs text-muted-foreground">→ {status}</span>
                    ) : null}
                  </span>
                </td>
                <td className={ADMIN_TD}>{entry.actorName}</td>
                {showTarget ? (
                  <td className={ADMIN_TD}>
                    {entry.targetUserId ? (
                      <Link
                        href={`/admin/users/${entry.targetUserId}`}
                        className="font-medium text-primary hover:underline"
                      >
                        {entry.targetName ?? entry.targetUserId}
                      </Link>
                    ) : isHomeEdit ? (
                      <Link href="/admin/home" className="font-medium text-primary hover:underline">
                        {t('homeTarget')}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">
                        {email ?? entry.targetRef ?? '—'}
                      </span>
                    )}
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
