'use client';

import { CalendarClock, CheckCircle2, Flag, Hourglass } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { StarsDisplay } from '@/components/bookings/StarRating';
import { Button } from '@/components/ui/button';
import type { BookingItem } from '@/lib/sessions/queries';

/**
 * The step-2 blocks of a booking row (`docs/sessions-step2.md`) — not in the Figma file, drawn in
 * the row's own style: a time suggestion waiting for an answer (yours or theirs), and the
 * after-the-session area ("Did this session take place?", confirmations, report state, review).
 */

const EYEBROW = 'text-[11px] font-bold tracking-[0.3em] text-muted-foreground uppercase';

type ProposalBlockProps = {
  proposal: NonNullable<BookingItem['pendingProposal']>;
  personName: string;
  /** Formatted "Fri, 15 Aug · 11:00 GMT+2". */
  newWhen: string;
  currentWhen: string;
  expiresWhen: string;
  /** Still a request: with no answer the whole request expires, not just the suggestion. */
  isRequest: boolean;
  busy: boolean;
  onAccept: () => void;
  onDecline: () => void;
  onWithdraw: () => void;
};

export function ProposalBlock({
  proposal,
  personName,
  newWhen,
  currentWhen,
  expiresWhen,
  isRequest,
  busy,
  onAccept,
  onDecline,
  onWithdraw,
}: ProposalBlockProps) {
  const t = useTranslations('bookings.proposal');

  if (proposal.byMe) {
    return (
      <div className="flex flex-col gap-3 rounded-xl border border-dashed border-border p-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-start gap-2 text-base text-foreground">
          <Hourglass className="mt-1 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span>{t('byMe', { when: newWhen, name: personName })}</span>
        </p>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={onWithdraw}
          aria-label={t('withdrawLabel', { name: personName })}
          className="h-11 sm:shrink-0"
        >
          {t('withdraw')}
        </Button>
      </div>
    );
  }

  return (
    <div
      role="group"
      aria-label={t('fromOther', { name: personName })}
      className="flex flex-col gap-3 rounded-xl border border-primary bg-primary/10 p-4"
    >
      <p className="flex items-center gap-2 text-[11px] font-bold tracking-[0.3em] text-primary uppercase">
        <CalendarClock className="size-4 shrink-0" aria-hidden="true" />
        {t('fromOther', { name: personName })}
      </p>
      <div className="flex flex-col gap-1">
        <p className="font-display text-l text-foreground">{newWhen}</p>
        <p className="text-tiny text-muted-foreground">{t('now', { when: currentWhen })}</p>
        <p className="text-tiny text-muted-foreground">
          {t(isRequest ? 'expiresRequest' : 'expires', { date: expiresWhen })}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={busy}
          onClick={onAccept}
          aria-label={t('acceptLabel', { name: personName })}
          className="h-11 flex-1 sm:flex-none sm:px-6"
        >
          {t('accept')}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={onDecline}
          aria-label={t('declineLabel', { name: personName })}
          className="h-11 flex-1 sm:flex-none sm:px-6"
        >
          {t('decline')}
        </Button>
      </div>
    </div>
  );
}

function Pill({ children, tone = 'plain' }: { children: React.ReactNode; tone?: 'plain' | 'ok' }) {
  return (
    <li
      className={
        tone === 'ok'
          ? 'inline-flex items-center gap-1.5 rounded-full border border-success px-3 py-1 text-tiny text-success'
          : 'inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-tiny text-foreground'
      }
    >
      {children}
    </li>
  );
}

type AfterSessionProps = {
  item: BookingItem;
  personName: string;
  confirming: boolean;
  onConfirm: () => void;
  onReport: () => void;
};

/** True when `AfterSessionBlock` has anything to show. */
export function hasAfterSession(item: BookingItem): boolean {
  return (
    item.can.confirm ||
    item.can.report ||
    item.confirmedByMe ||
    item.confirmedByOther ||
    item.myReport !== null ||
    item.review !== null ||
    item.effectiveStatus === 'disputed'
  );
}

export function AfterSessionBlock({
  item,
  personName,
  confirming,
  onConfirm,
  onReport,
}: AfterSessionProps) {
  const t = useTranslations('bookings.after');
  const disputed = item.effectiveStatus === 'disputed';
  const both = item.confirmedByMe && item.confirmedByOther;
  const showConfirmations = !disputed && (item.confirmedByMe || item.confirmedByOther);

  const reportLine = item.myReport
    ? item.myReport.status === 'open'
      ? t('reportOpen')
      : item.myReport.outcome === 'took_place'
        ? t('reportTookPlace')
        : item.myReport.outcome === 'did_not_take_place'
          ? t('reportDidNotTakePlace')
          : t('reportResolved')
    : null;

  return (
    <div className="flex flex-col gap-3">
      {item.can.confirm ? (
        <div
          role="group"
          aria-label={t('question')}
          className="flex flex-col gap-3 rounded-xl bg-[#242424] p-4 lg:flex-row lg:items-center lg:justify-between"
        >
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-base text-foreground">{t('question')}</p>
            <p className="text-tiny text-muted-foreground">
              {item.confirmedByOther ? t('otherConfirmed', { name: personName }) : t('hint')}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={confirming}
              onClick={onConfirm}
              className="h-11 flex-1 px-5 lg:flex-none"
            >
              {t('yes')}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={onReport}
              className="h-11 flex-1 px-5 lg:flex-none"
            >
              {t('report')}
            </Button>
          </div>
        </div>
      ) : null}

      {showConfirmations || (item.can.report && !item.can.confirm) ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {showConfirmations ? (
            <ul className="flex flex-wrap gap-2">
              {both ? (
                <Pill tone="ok">
                  <CheckCircle2 className="size-4" aria-hidden="true" />
                  {t('confirmedBoth')}
                </Pill>
              ) : item.confirmedByMe ? (
                <Pill>
                  <CheckCircle2 className="size-4" aria-hidden="true" />
                  {t('confirmedByMe')}
                </Pill>
              ) : (
                <Pill>{t('confirmedByOther', { name: personName })}</Pill>
              )}
            </ul>
          ) : (
            <span />
          )}
          {item.can.report && !item.can.confirm ? (
            <button
              type="button"
              onClick={onReport}
              className="inline-flex cursor-pointer items-center gap-2 rounded-sm text-tiny text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Flag className="size-4" aria-hidden="true" />
              {t('report')}
            </button>
          ) : null}
        </div>
      ) : null}

      {reportLine || (disputed && !item.myReport) ? (
        <p
          role="status"
          className="flex items-start gap-2 rounded-xl border border-[#f5c64d] p-4 text-tiny text-foreground"
        >
          <Hourglass className="mt-0.5 size-4 shrink-0 text-[#f5c64d]" aria-hidden="true" />
          <span>{reportLine ?? t('underReview')}</span>
        </p>
      ) : null}

      {item.review ? (
        <div className="flex flex-col gap-2 rounded-xl border border-[#2a2a2a] p-4">
          <p className={EYEBROW}>
            {item.asMindsetter ? t('reviewReceived', { name: personName }) : t('reviewYours')}
          </p>
          <StarsDisplay rating={item.review.rating} />
          {item.review.body ? (
            <p className="text-base break-words whitespace-pre-line text-foreground">
              {item.review.body}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
