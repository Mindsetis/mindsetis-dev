'use client';

import { BadgeCheck, Ban, Eye, EyeOff, Gavel, KeyRound, ShieldAlert, Tag } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState, useTransition } from 'react';

import {
  setIndustryCustomStatus,
  setUserAdmin,
  setUserBlocked,
  setUserPublished,
  setUserVerified,
} from '@/app/[locale]/(app)/admin/actions';
import { ADMIN_PANEL, AdminPanelHeading, IconChip, type PillTone } from '@/components/admin/ui';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/sonner';
import { useRouter } from '@/i18n/navigation';
import type { ActionResult } from '@/lib/api';
import { cn } from '@/lib/utils';

type AdminUserActionsProps = {
  userId: string;
  isSelf: boolean;
  isMindsetter: boolean;
  hasMindsetterPage: boolean;
  verified: boolean;
  published: boolean;
  blocked: boolean;
  isAdmin: boolean;
  industryCustom: string | null;
  industryCustomStatus: string | null;
};

type ConfirmKind = 'block' | 'grantAdmin' | 'revokeAdmin' | null;

type Row = {
  key: string;
  icon: ReactNode;
  /** Chip colour = the current state of this switch (teal on, grey off, amber waiting, red risky). */
  tone: PillTone;
  title: string;
  detail?: string;
  hint: string;
  /** Buttons under the text instead of beside it (a pair of buttons would squeeze the text). */
  stack?: boolean;
  button: ReactNode;
};

/** Compact admin-row button: the site's `sm` (46px, 16px bold) is too heavy for a list of six. */
const ROW_BUTTON = 'h-10 px-4 text-sm';
const DANGER_BUTTON =
  'border-error/60 text-error hover:border-error hover:bg-error/10 hover:text-error active:text-error';

/**
 * The admin's switches for one person, in two panels: everyday moderation, and the access
 * changes (block, admin role) on a red-tinted panel so they never look like routine buttons.
 * Each button calls one Server Action (which re-checks the admin role; the database writes the
 * activity log), then refreshes the page so every badge and the log show the new state. Blocking
 * and the admin role ask for confirmation first.
 */
export function AdminUserActions(props: AdminUserActionsProps) {
  const t = useTranslations('admin.user.actions');
  const tErrors = useTranslations('admin.errors');
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [confirm, setConfirm] = useState<ConfirmKind>(null);

  const run = (action: () => Promise<ActionResult<unknown>>) => {
    startTransition(async () => {
      const result = await action();
      if (result.ok) {
        toast.success(t('saved'));
        router.refresh();
      } else {
        toast.error(result.error.message || tErrors('generic'));
      }
    });
  };

  const { userId } = props;

  const moderation: Row[] = [
    {
      key: 'verify',
      icon: <BadgeCheck />,
      tone: props.verified ? 'success' : 'muted',
      title: t('verifyTitle'),
      hint: t('verifyHint'),
      button: (
        <Button
          type="button"
          size="sm"
          className={ROW_BUTTON}
          variant={props.verified ? 'outline' : 'primary'}
          disabled={isPending}
          onClick={() => run(() => setUserVerified({ userId, value: !props.verified }))}
        >
          {props.verified ? t('unverify') : t('verify')}
        </Button>
      ),
    },
  ];

  // Every page can be hidden (19.11.2026): a Mindsetter's once it exists, a Member's always
  // (Member pages are open to guests too).
  if (!props.isMindsetter || props.hasMindsetterPage) {
    moderation.push({
      key: 'publish',
      icon: props.published ? <Eye /> : <EyeOff />,
      tone: props.published ? 'info' : 'muted',
      title: t('publishTitle'),
      hint: t('publishHint'),
      button: (
        <Button
          type="button"
          size="sm"
          className={ROW_BUTTON}
          variant={props.published ? 'outline' : 'primary'}
          disabled={isPending}
          onClick={() => run(() => setUserPublished({ userId, value: !props.published }))}
        >
          {props.published ? t('unpublish') : t('publish')}
        </Button>
      ),
    });
  }

  if (props.industryCustom) {
    const status = props.industryCustomStatus;
    moderation.push({
      key: 'industry',
      icon: <Tag />,
      tone: status === 'approved' ? 'success' : status === 'rejected' ? 'danger' : 'warning',
      title: t('industryTitle'),
      detail: props.industryCustom,
      hint: t('industryHint'),
      stack: true,
      button: (
        <span className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            className={ROW_BUTTON}
            variant={status === 'approved' ? 'outline' : 'primary'}
            disabled={isPending || status === 'approved'}
            onClick={() => run(() => setIndustryCustomStatus({ userId, status: 'approved' }))}
          >
            {t('approveIndustry')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className={cn(ROW_BUTTON, status !== 'rejected' && DANGER_BUTTON)}
            disabled={isPending || status === 'rejected'}
            onClick={() => run(() => setIndustryCustomStatus({ userId, status: 'rejected' }))}
          >
            {t('rejectIndustry')}
          </Button>
        </span>
      ),
    });
  }

  const access: Row[] = [
    {
      key: 'block',
      icon: <Ban />,
      tone: props.blocked ? 'danger' : 'muted',
      title: t('blockTitle'),
      hint: t('blockHint'),
      button: props.blocked ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className={ROW_BUTTON}
          disabled={isPending}
          onClick={() => run(() => setUserBlocked({ userId, value: false }))}
        >
          {t('unblock')}
        </Button>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className={cn(ROW_BUTTON, DANGER_BUTTON)}
          // Admins can't be blocked (the server refuses too) — remove the role first.
          disabled={isPending || props.isSelf || props.isAdmin}
          onClick={() => setConfirm('block')}
        >
          {t('block')}
        </Button>
      ),
    },
    {
      key: 'admin',
      icon: <KeyRound />,
      tone: props.isAdmin ? 'accent' : 'muted',
      title: t('adminTitle'),
      hint: t('adminHint'),
      button: props.isAdmin ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className={cn(ROW_BUTTON, !props.isSelf && DANGER_BUTTON)}
          disabled={isPending || props.isSelf}
          onClick={() => setConfirm('revokeAdmin')}
        >
          {t('removeAdmin')}
        </Button>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className={ROW_BUTTON}
          disabled={isPending}
          onClick={() => setConfirm('grantAdmin')}
        >
          {t('makeAdmin')}
        </Button>
      ),
    },
  ];

  const confirmCopy =
    confirm === 'block'
      ? { title: t('confirmBlockTitle'), body: t('confirmBlockBody'), cta: t('confirmBlock') }
      : confirm === 'grantAdmin'
        ? { title: t('confirmAdminTitle'), body: t('confirmAdminBody'), cta: t('confirmAdmin') }
        : confirm === 'revokeAdmin'
          ? {
              title: t('confirmRemoveAdminTitle'),
              body: t('confirmRemoveAdminBody'),
              cta: t('confirmRemoveAdmin'),
            }
          : null;

  const onConfirm = () => {
    const kind = confirm;
    setConfirm(null);
    if (kind === 'block') run(() => setUserBlocked({ userId, value: true }));
    if (kind === 'grantAdmin') run(() => setUserAdmin({ userId, value: true }));
    if (kind === 'revokeAdmin') run(() => setUserAdmin({ userId, value: false }));
  };

  const renderRows = (rows: Row[], divider: string) => (
    <ul className={cn('flex flex-col divide-y', divider)}>
      {rows.map((row) => (
        <li
          key={row.key}
          className={cn(
            'flex flex-col gap-3 py-4 first:pt-0 last:pb-0',
            !row.stack && 'sm:flex-row sm:items-center sm:justify-between sm:gap-6',
          )}
        >
          <div className="flex min-w-0 items-start gap-3">
            <IconChip tone={row.tone} className="mt-0.5 size-9 rounded-lg [&_svg]:size-[18px]">
              {row.icon}
            </IconChip>
            <div className="flex min-w-0 flex-col gap-1">
              <p className="text-sm font-bold text-foreground">{row.title}</p>
              {row.detail ? (
                <p className="w-fit max-w-full rounded-md bg-white/[0.06] px-2 py-0.5 text-sm break-words text-foreground">
                  {row.detail}
                </p>
              ) : null}
              <p className="text-sm text-muted-foreground sm:max-w-[440px]">{row.hint}</p>
            </div>
          </div>
          <div className={cn('shrink-0 pl-12', !row.stack && 'sm:pl-0')}>{row.button}</div>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="flex flex-col gap-6">
      <section className={cn(ADMIN_PANEL, 'flex flex-col gap-5 p-5 sm:p-6')}>
        <AdminPanelHeading icon={<Gavel />} title={t('moderationTitle')} />
        {renderRows(moderation, 'divide-white/[0.06]')}
      </section>

      <section
        className={cn(
          ADMIN_PANEL,
          'flex flex-col gap-5 bg-gradient-to-b from-error/[0.07] to-transparent p-5 ring-error/25 sm:p-6',
        )}
      >
        <AdminPanelHeading icon={<ShieldAlert />} tone="danger" title={t('accessTitle')} />
        {renderRows(access, 'divide-error/15')}
      </section>

      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmCopy?.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirmCopy?.body}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={onConfirm}>{confirmCopy?.cta}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
