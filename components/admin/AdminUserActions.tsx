'use client';

import {
  BadgeCheck,
  Ban,
  Eye,
  EyeOff,
  Gavel,
  KeyRound,
  ListChecks,
  ShieldAlert,
  Tag,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState, useTransition } from 'react';

import {
  reviewProfile,
  setIndustryCustomStatus,
  setUserBlocked,
  setUserPublished,
  setUserRole,
  setUserVerified,
} from '@/app/[locale]/(app)/admin/actions';
import { LetterDialog, type LetterResult } from '@/components/admin/LetterDialog';
import {
  ADMIN_FIELD,
  ADMIN_PANEL,
  AdminPanelHeading,
  IconChip,
  type PillTone,
} from '@/components/admin/ui';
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
import { letterName } from '@/lib/validation/letters';
import type { StaffRole } from '@/lib/validation/roles';

type CatalogStatus = 'pending' | 'approved' | 'rejected';

type AdminUserActionsProps = {
  userId: string;
  /** First name for the greeting in the letters; null when the profile has none yet. */
  firstName: string | null;
  isSelf: boolean;
  isMindsetter: boolean;
  hasMindsetterPage: boolean;
  verified: boolean;
  published: boolean;
  blocked: boolean;
  /** The person's team role, if they have one. */
  teamRole: StaffRole | null;
  industryCustom: string | null;
  industryCustomStatus: string | null;
  catalog: {
    status: CatalogStatus;
    /** The profile is complete enough to be listed (so approval actually puts them in Explore). */
    ready: boolean;
    /** "Decided 9 Dec 2026, 10:12 by Name", already formatted; null before any decision. */
    reviewedLabel: string | null;
    note: string | null;
    /** Rejected, and the person asked for another look: the date, already formatted. */
    resubmittedLabel: string | null;
  };
  /** What the VIEWER's team role may do (the Server Actions check again). */
  can: { manage: boolean; moderate: boolean; team: boolean };
};

type RoleChoice = StaffRole | 'none';

type Row = {
  key: string;
  icon: ReactNode;
  /** Chip colour = the current state of this switch (teal on, grey off, amber waiting, red risky). */
  tone: PillTone;
  title: string;
  detail?: string;
  hint: string;
  /** More lines under the hint (dates, notes, warnings). */
  extra?: ReactNode;
  /** Buttons under the text instead of beside it (a pair of buttons would squeeze the text). */
  stack?: boolean;
  button: ReactNode;
};

/** Compact admin-row button: the site's `sm` (46px, 16px bold) is too heavy for a list of six. */
const ROW_BUTTON = 'h-10 px-4 text-sm';
const DANGER_BUTTON =
  'border-error/60 text-error hover:border-error hover:bg-error/10 hover:text-error active:text-error';
const ROLE_CHOICES: RoleChoice[] = ['none', 'admin', 'manager', 'moderator'];

/**
 * The admin's switches for one person, in two panels: everyday moderation (catalog review,
 * Verified, page, own industry) and the access changes (block, team role) on a red-tinted panel so
 * they never look like routine buttons. A row shows only for a viewer whose team role may use it
 * (`can`; moderators review, managers also edit and block, only admins give roles). Each button
 * calls one Server Action (which re-checks the permission; the database writes the activity log),
 * then refreshes the page so every badge and the log show the new state. Team-role changes ask for
 * confirmation first; rejecting and blocking open the letter the person gets (`LetterDialog`).
 */
export function AdminUserActions(props: AdminUserActionsProps) {
  const t = useTranslations('admin.user.actions');
  const tLetters = useTranslations('admin.letters');
  const tErrors = useTranslations('admin.errors');
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [letterOpen, setLetterOpen] = useState<'reject' | 'block' | null>(null);
  const currentRole: RoleChoice = props.teamRole ?? 'none';
  const [roleChoice, setRoleChoice] = useState<RoleChoice>(currentRole);
  const [roleConfirm, setRoleConfirm] = useState<RoleChoice | null>(null);

  /** "…told by email" only when the email was really queued; null = it wasn't (show a warning). */
  const emailMessage = (data: unknown, told: string): string | null => {
    const { changed, emailed } = data as { changed?: boolean; emailed?: boolean | null };
    if (emailed) return told;
    return changed && emailed === false ? null : t('saved');
  };

  const run = (
    action: () => Promise<ActionResult<unknown>>,
    message?: (data: unknown) => string | null,
    onDone?: () => void,
  ) => {
    startTransition(async () => {
      const result = await action();
      if (result.ok) {
        const text = message ? message(result.data) : t('saved');
        if (text === null) toast.warning(t('savedNoEmail'));
        else toast.success(text);
        onDone?.();
        router.refresh();
      } else {
        toast.error(result.error.message || tErrors('generic'));
      }
    });
  };

  const { userId, can } = props;

  const moderation: Row[] = [];

  if (can.moderate) {
    const { status, ready, reviewedLabel, note: reviewNote, resubmittedLabel } = props.catalog;
    moderation.push({
      key: 'catalog',
      icon: <ListChecks />,
      tone:
        status === 'approved'
          ? 'success'
          : status === 'rejected' && !resubmittedLabel
            ? 'danger'
            : 'warning',
      title: t('catalogTitle'),
      detail: t(`catalogStatus.${resubmittedLabel ? 'resubmitted' : status}`),
      hint: t('catalogHint'),
      extra: (
        <span className="flex flex-col gap-1 text-sm text-muted-foreground sm:max-w-[440px]">
          {resubmittedLabel ? <span className="text-[#f5b74f]">{resubmittedLabel}</span> : null}
          {reviewedLabel && status !== 'pending' ? <span>{reviewedLabel}</span> : null}
          {reviewNote ? (
            <span className="break-words whitespace-pre-line">
              {t('catalogNote', { note: reviewNote })}
            </span>
          ) : null}
          {!ready ? <span className="text-[#f5b74f]">{t('catalogNotReady')}</span> : null}
          {props.isSelf ? <span>{t('catalogSelf')}</span> : null}
        </span>
      ),
      stack: true,
      button: (
        <span className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            className={ROW_BUTTON}
            variant={status === 'approved' ? 'outline' : 'primary'}
            disabled={isPending || props.isSelf || status === 'approved'}
            onClick={() =>
              run(
                () => reviewProfile({ userId, decision: 'approved' }),
                (data) => emailMessage(data, t('approveSaved')),
              )
            }
          >
            {t('approveCatalog')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className={cn(ROW_BUTTON, DANGER_BUTTON)}
            disabled={isPending || props.isSelf}
            onClick={() => setLetterOpen('reject')}
          >
            {t('rejectCatalog')}
          </Button>
        </span>
      ),
    });
  }

  if (can.manage) {
    moderation.push({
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
    });
  }

  // Every page can be hidden (19.11.2026): a Mindsetter's once it exists, a Member's always
  // (Member pages are open to guests too).
  if (can.moderate && (!props.isMindsetter || props.hasMindsetterPage)) {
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

  if (can.moderate && props.industryCustom) {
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

  const access: Row[] = [];

  if (can.manage) {
    access.push({
      key: 'block',
      icon: <Ban />,
      tone: props.blocked ? 'danger' : 'muted',
      title: t('blockTitle'),
      hint: props.teamRole && !props.blocked ? t('blockTeamHint') : t('blockHint'),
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
          // A person with a team role can't be blocked (the server refuses too) — remove the
          // role first; nor can you block yourself.
          disabled={isPending || props.isSelf || props.teamRole !== null}
          onClick={() => setLetterOpen('block')}
        >
          {t('block')}
        </Button>
      ),
    });
  }

  if (can.team) {
    access.push({
      key: 'team',
      icon: <KeyRound />,
      tone: props.teamRole ? 'accent' : 'muted',
      title: t('teamRoleTitle'),
      detail: t(`roles.${currentRole}`),
      hint: props.isSelf ? t('teamRoleSelf') : t('teamRoleHint'),
      stack: true,
      button: (
        <span className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor={`team-role-${userId}`}>
            {t('teamRoleSelect')}
          </label>
          <select
            id={`team-role-${userId}`}
            value={roleChoice}
            onChange={(event) => setRoleChoice(event.target.value as RoleChoice)}
            disabled={isPending || props.isSelf}
            className={cn(ADMIN_FIELD, 'h-10 w-auto min-w-[160px]')}
          >
            {ROLE_CHOICES.map((choice) => (
              <option key={choice} value={choice}>
                {t(`roles.${choice}`)}
              </option>
            ))}
          </select>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className={ROW_BUTTON}
            disabled={isPending || props.isSelf || roleChoice === currentRole}
            onClick={() => setRoleConfirm(roleChoice)}
          >
            {t('teamRoleApply')}
          </Button>
        </span>
      ),
    });
  }

  const onConfirmRole = () => {
    const next = roleConfirm;
    setRoleConfirm(null);
    if (!next) return;
    run(
      () => setUserRole({ userId, role: next === 'none' ? null : next }),
      undefined,
      // Server state wins: after the refresh the select follows the saved role again.
      () => setRoleChoice(next),
    );
  };

  const onReject = ({ letter, note }: LetterResult) =>
    run(
      () => reviewProfile({ userId, decision: 'rejected', note, letter }),
      (data) => emailMessage(data, t('rejectSaved')),
      () => setLetterOpen(null),
    );

  const onBlock = ({ letter }: LetterResult) =>
    run(
      () => setUserBlocked({ userId, value: true, letter: letter ?? undefined }),
      (data) => emailMessage(data, t('blockSaved')),
      () => setLetterOpen(null),
    );

  const draft = (kind: 'changes' | 'closed') => ({
    subject: tLetters(`drafts.${kind}.subject`),
    body: tLetters(`drafts.${kind}.body`, {
      name: letterName(props.firstName, tLetters('noName')),
    }),
  });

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
              {row.extra}
            </div>
          </div>
          <div className={cn('shrink-0 pl-12', !row.stack && 'sm:pl-0')}>{row.button}</div>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="flex flex-col gap-6">
      {moderation.length > 0 ? (
        <section className={cn(ADMIN_PANEL, 'flex flex-col gap-5 p-5 sm:p-6')}>
          <AdminPanelHeading icon={<Gavel />} title={t('moderationTitle')} />
          {renderRows(moderation, 'divide-white/[0.06]')}
        </section>
      ) : null}

      {access.length > 0 ? (
        <section
          className={cn(
            ADMIN_PANEL,
            'flex flex-col gap-5 bg-gradient-to-b from-error/[0.07] to-transparent p-5 ring-error/25 sm:p-6',
          )}
        >
          <AdminPanelHeading icon={<ShieldAlert />} tone="danger" title={t('accessTitle')} />
          {renderRows(access, 'divide-error/15')}
        </section>
      ) : null}

      <AlertDialog
        open={roleConfirm !== null}
        onOpenChange={(open) => !open && setRoleConfirm(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('confirmRoleTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {roleConfirm
                ? `${t(`roles.${roleConfirm}`)}. ${t(`confirmRoleBody.${roleConfirm}`)}`
                : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={onConfirmRole}>{t('confirmRole')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <LetterDialog
        open={letterOpen === 'reject'}
        onOpenChange={(open) => setLetterOpen(open ? 'reject' : null)}
        title={t('rejectTitle')}
        description={t('rejectBody')}
        draft={draft('changes')}
        // A repeated rejection starts from the last note; after a new request it starts empty.
        askForChanges={{
          initial: props.catalog.resubmittedLabel ? '' : (props.catalog.note ?? ''),
        }}
        confirmLabel={t('rejectConfirm')}
        danger
        isPending={isPending}
        onSubmit={onReject}
      />
      <LetterDialog
        open={letterOpen === 'block'}
        onOpenChange={(open) => setLetterOpen(open ? 'block' : null)}
        title={t('confirmBlockTitle')}
        description={t('confirmBlockBody')}
        draft={draft('closed')}
        confirmLabel={t('confirmBlock')}
        confirmWithoutEmailLabel={t('confirmBlockNoEmail')}
        danger
        isPending={isPending}
        onSubmit={onBlock}
      />
    </div>
  );
}
