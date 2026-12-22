'use client';

import { Ban, CheckCircle2, ChevronDown, Clock, XCircle } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';

import {
  confirmSessionHappened,
  withdrawProposal,
} from '@/app/[locale]/(app)/dashboard/bookings/actions';
import {
  formatClock,
  formatDay,
  formatDayAndClock,
  formatRange,
  formatShortDay,
  formatZone,
  isValidTimeZone,
  JOIN_OPENS_BEFORE_MS,
  useNow,
  useViewerTimeZone,
} from '@/components/bookings/booking-time';
import {
  AcceptDialog,
  errorKey,
  isStale,
  ReasonDialog,
  TooEarlyDialog,
} from '@/components/bookings/BookingDialogs';
import {
  AfterSessionBlock,
  hasAfterSession,
  ProposalBlock,
} from '@/components/bookings/BookingExtras';
import {
  ChangeTimeDialog,
  ProposalDialog,
  ReportDialog,
  ReviewDialog,
} from '@/components/bookings/SessionDialogs';
import { AccountAvatar } from '@/components/layout/AccountAvatar';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/sonner';
import { Link, usePathname, useRouter } from '@/i18n/navigation';
import type { ActionResult } from '@/lib/api/result';
import type { BookingItem } from '@/lib/sessions/queries';
import { cn } from '@/lib/utils';

type Dialogs =
  | 'accept'
  | 'decline'
  | 'cancel'
  | 'early'
  | 'change'
  | 'proposalAccept'
  | 'proposalDecline'
  | 'review'
  | 'report'
  | null;

/** `?do=` values a link (the notifications bell) may ask the row to open on load. */
export type RowAutoAction = 'accept' | 'decline' | 'review' | 'change';

const STATUS_STYLE: Record<
  BookingItem['effectiveStatus'],
  { className: string; Icon: typeof Clock }
> = {
  requested: { className: 'border-[#f5c64d] text-[#f5c64d]', Icon: Clock },
  scheduled: { className: 'border-success text-success', Icon: CheckCircle2 },
  completed: { className: 'border-border text-muted-foreground', Icon: CheckCircle2 },
  cancelled: { className: 'border-border text-muted-foreground', Icon: Ban },
  declined: { className: 'border-border text-muted-foreground', Icon: XCircle },
  expired: { className: 'border-border text-muted-foreground', Icon: Clock },
  disputed: { className: 'border-[#f5c64d] text-[#f5c64d]', Icon: Clock },
};

function StatusBadge({ status }: { status: BookingItem['effectiveStatus'] }) {
  const t = useTranslations('bookings.status');
  const { className, Icon } = STATUS_STYLE[status];
  return (
    <span
      className={cn(
        'inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-tiny',
        className,
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden="true" />
      {t(status)}
    </span>
  );
}

type BookingRowProps = {
  item: BookingItem;
  /** The Mindsetter's saved default meeting link (prefills the Accept dialog). */
  defaultLink: string;
  /** The app makes Google Meet links itself (the Accept dialog needs no link then). */
  autoMeet?: boolean;
  /** Opened from a link (`?session=<id>`): scroll to it, highlight it, expand it. */
  focused?: boolean;
  /** `?do=` — open this dialog once on load. */
  autoAction?: RowAutoAction | null;
};

/** The dialog a `?do=` link asks for, if that action is possible for this booking right now. */
function dialogFromLink(item: BookingItem, action: RowAutoAction | null | undefined): Dialogs {
  if (!action) return null;
  const forProposal = item.pendingProposal !== null && !item.pendingProposal.byMe;
  const isRequestForMe = item.asMindsetter && item.effectiveStatus === 'requested';
  if (action === 'accept') {
    return forProposal ? 'proposalAccept' : isRequestForMe ? 'accept' : null;
  }
  if (action === 'decline') {
    return forProposal ? 'proposalDecline' : isRequestForMe ? 'decline' : null;
  }
  if (action === 'review') return item.can.review ? 'review' : null;
  return item.can.propose ? 'change' : null;
}

/**
 * One booking, Figma `617:5594` / `618:5906` / `639:7367` (desktop row) and `1075:14934` (mobile
 * card). Actions by state:
 *  - requested, I am the Mindsetter → Accept / Decline
 *  - requested, I booked           → Cancel request
 *  - scheduled                     → Join (when there is a link) / Cancel
 *  - past (completed, cancelled, declined, expired) → status only
 * "Details" opens the expanded view (`638:6842`) in place.
 *
 * Step 2 adds: Change the time (scheduled) / Suggest another time (request, Mindsetter), a time
 * suggestion waiting for an answer, "Did this session take place?", Report a problem, Leave a
 * review and the confirmation / report / review lines (`BookingExtras`, `SessionDialogs`).
 * On the Upcoming list the row's Cancel button is replaced by the "Cancel the session" link inside
 * the Change dialog (as in the design) while a change is possible; otherwise Cancel stays.
 */
export function BookingRow({
  item,
  defaultLink,
  autoMeet = false,
  focused = false,
  autoAction = null,
}: BookingRowProps) {
  const t = useTranslations('bookings');
  const locale = useLocale();
  const router = useRouter();
  const viewerZone = useViewerTimeZone();
  const now = useNow();
  const panelId = useId();
  const rowRef = useRef<HTMLLIElement>(null);
  const [expanded, setExpanded] = useState(focused);
  const [highlight, setHighlight] = useState(focused);
  const [dialog, setDialog] = useState<Dialogs>(() => dialogFromLink(item, autoAction));
  const [busy, setBusy] = useState<'confirm' | 'withdraw' | null>(null);

  // `?do=` is one-shot: tell the viewer when the action is no longer possible, then drop it from
  // the URL (keeping `tab` / `session`) so a reload or a later action can't re-trigger it.
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const linkHandled = useRef(false);
  useEffect(() => {
    if (!autoAction || linkHandled.current) return;
    linkHandled.current = true;
    if (dialogFromLink(item, autoAction) === null) toast.info(t('linkGone'));
    const params = new URLSearchParams(searchParams.toString());
    params.delete('do');
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    // Runs once for the link that mounted this row.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!focused) return;
    rowRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const timer = window.setTimeout(() => setHighlight(false), 4000);
    return () => window.clearTimeout(timer);
  }, [focused]);

  /** Direct row actions (no dialog): failures become a localized toast; stale ones refresh. */
  async function run(
    kind: 'confirm' | 'withdraw',
    call: () => Promise<ActionResult<unknown>>,
    success: string,
  ) {
    setBusy(kind);
    try {
      const result = await call();
      if (!result.ok) {
        toast.error(t(`errors.${errorKey(result.error.code)}`));
        if (isStale(result.error.code)) router.refresh();
        return;
      }
      toast.success(success);
    } catch {
      toast.error(t('errors.generic'));
    } finally {
      setBusy(null);
    }
  }

  const status = item.effectiveStatus;
  const personName = item.other.name;
  const theirZone =
    item.asMindsetter && isValidTimeZone(item.bookerTimeZone) ? item.bookerTimeZone : null;
  const showTheirTime = theirZone !== null && theirZone !== viewerZone;

  const isRequestForMe = item.asMindsetter && status === 'requested';
  const isWaitingMine = !item.asMindsetter && status === 'requested';
  const isUpcoming = status === 'scheduled';

  const dayAndClock = formatDayAndClock(item.startsAt, locale, viewerZone);
  const zoneLabel = formatZone(item.startsAt, locale, viewerZone);
  const whenWithZone = `${dayAndClock} ${zoneLabel}`;
  const metaParts = [
    item.topic?.trim() || t('noTopic'),
    t('minutes', { minutes: item.durationMin }),
    t('free'),
  ];

  const whenOf = (iso: string) =>
    `${formatDayAndClock(iso, locale, viewerZone)} ${formatZone(iso, locale, viewerZone)}`;
  const proposal = item.pendingProposal;
  const canChange = item.can.propose;
  const showAfter = hasAfterSession(item);
  const showExtras = proposal !== null || showAfter;
  const shortDay = formatShortDay(item.startsAt, locale, viewerZone);
  const sessionSummary = t('after.summary', {
    topic: item.topic?.trim() || t('noTopic'),
    minutes: item.durationMin,
    date: shortDay,
  });

  const detailsLabel = expanded ? t('actions.hideDetails') : t('actions.details');

  function handleJoin(event: React.MouseEvent<HTMLAnchorElement>) {
    // Checked at click time (not render time) so a stale tab can't open the room early.
    if (new Date(item.startsAt).getTime() - Date.now() > JOIN_OPENS_BEFORE_MS) {
      event.preventDefault();
      setDialog('early');
    }
  }

  // Relative hint for the expanded view; only once the browser clock is known.
  let relative: string | null = null;
  if (now > 0 && (isUpcoming || status === 'requested')) {
    const diff = new Date(item.startsAt).getTime() - now;
    if (diff > 0) {
      const days = Math.floor(diff / 86_400_000);
      const hours = Math.floor(diff / 3_600_000);
      relative =
        days >= 1
          ? t('details.inDays', { count: days })
          : hours >= 1
            ? t('details.inHours', { count: hours })
            : t('details.soon');
    }
  }

  const personNode = item.asMindsetter ? (
    <span className="truncate">{personName}</span>
  ) : item.other.username ? (
    <Link
      href={`/mindsetters/${item.other.username}`}
      aria-label={t('actions.viewProfile', { name: personName })}
      className="truncate hover:text-primary"
    >
      {personName}
    </Link>
  ) : (
    <span className="truncate">{personName}</span>
  );

  const buttonClass = 'h-11 flex-1 px-4 lg:h-14 lg:flex-none lg:px-6';

  return (
    <li
      ref={rowRef}
      id={`booking-${item.id}`}
      className={cn(
        'relative scroll-mt-24 rounded-xl border bg-card transition-colors',
        expanded || highlight ? 'border-primary' : 'border-[#2a2a2a]',
        highlight && 'ring-2 ring-primary/40',
      )}
    >
      <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-4 p-4 lg:flex lg:flex-wrap lg:gap-x-6 lg:gap-y-4 lg:py-4 lg:pr-16 lg:pl-6">
        <div className="flex min-w-0 items-center gap-3 lg:w-[270px] lg:shrink-0">
          <AccountAvatar
            avatarUrl={item.other.avatarUrl}
            displayName={personName}
            className="size-10 shrink-0 lg:size-12"
          />
          <div className="flex min-w-0 flex-col">
            <div className="flex min-w-0 text-base text-foreground">{personNode}</div>
            <p className="truncate text-tiny text-muted-foreground">{metaParts.join(' · ')}</p>
          </div>
        </div>

        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={panelId}
          aria-label={t('actions.detailsLabel', { name: personName })}
          title={detailsLabel}
          onClick={() => setExpanded((open) => !open)}
          className="col-start-2 row-start-1 flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring lg:absolute lg:top-5 lg:right-4"
        >
          <ChevronDown
            className={cn('size-5 transition-transform', expanded && 'rotate-180')}
            aria-hidden="true"
          />
        </button>

        <div className="col-span-2 flex items-center justify-between gap-3 lg:contents">
          <div className="flex min-w-0 flex-col lg:w-[210px] lg:shrink-0">
            <p className="text-base text-foreground">{dayAndClock}</p>
            <p className="truncate text-tiny text-muted-foreground">
              {showTheirTime && theirZone
                ? t('theirTime', {
                    time: formatClock(item.startsAt, locale, theirZone),
                    zone: formatZone(item.startsAt, locale, theirZone),
                  })
                : zoneLabel}
            </p>
          </div>
          <StatusBadge status={status} />
        </div>

        {isRequestForMe || isWaitingMine || isUpcoming || item.can.review ? (
          <div className="col-span-2 flex flex-wrap items-center gap-2 lg:ml-auto lg:min-w-0 lg:flex-none lg:justify-end">
            {item.can.review ? (
              <Button
                type="button"
                variant="outline"
                className={buttonClass}
                aria-label={t('actions.reviewLabel', { name: personName })}
                onClick={() => setDialog('review')}
              >
                {t('actions.review')}
              </Button>
            ) : null}

            {isRequestForMe ? (
              <>
                <Button
                  type="button"
                  className={buttonClass}
                  aria-label={t('actions.acceptLabel', { name: personName })}
                  onClick={() => setDialog('accept')}
                >
                  {t('actions.accept')}
                </Button>
                {canChange ? (
                  <Button
                    type="button"
                    variant="outline"
                    className={cn(buttonClass, 'basis-full lg:basis-auto')}
                    aria-label={t('actions.suggestLabel', { name: personName })}
                    onClick={() => setDialog('change')}
                  >
                    {t('actions.suggest')}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  className={buttonClass}
                  aria-label={t('actions.declineLabel', { name: personName })}
                  onClick={() => setDialog('decline')}
                >
                  {t('actions.decline')}
                </Button>
              </>
            ) : null}

            {isUpcoming ? (
              <>
                {item.meetUrl ? (
                  <Button asChild className={buttonClass}>
                    <a
                      href={item.meetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={t('actions.joinLabel', { name: personName })}
                      onClick={handleJoin}
                    >
                      {t('actions.join')}
                    </a>
                  </Button>
                ) : null}
                {canChange ? (
                  <Button
                    type="button"
                    variant="outline"
                    className={buttonClass}
                    aria-label={t('actions.changeLabel', { name: personName })}
                    onClick={() => setDialog('change')}
                  >
                    {t('actions.change')}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    className={buttonClass}
                    aria-label={t('actions.cancelLabel', { name: personName })}
                    onClick={() => setDialog('cancel')}
                  >
                    {t('actions.cancel')}
                  </Button>
                )}
              </>
            ) : null}

            {isWaitingMine ? (
              <Button
                type="button"
                variant="outline"
                className={buttonClass}
                aria-label={t('actions.cancelRequestLabel', { name: personName })}
                onClick={() => setDialog('cancel')}
              >
                {t('actions.cancelRequest')}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      {showExtras ? (
        <div className="flex flex-col gap-3 border-t border-[#2a2a2a] p-4 lg:px-6">
          {proposal ? (
            <ProposalBlock
              proposal={proposal}
              personName={personName}
              newWhen={whenOf(proposal.startsAt)}
              currentWhen={whenOf(item.startsAt)}
              expiresWhen={whenOf(proposal.expiresAt)}
              isRequest={item.status === 'requested'}
              busy={busy === 'withdraw'}
              onAccept={() => setDialog('proposalAccept')}
              onDecline={() => setDialog('proposalDecline')}
              onWithdraw={() =>
                void run(
                  'withdraw',
                  () => withdrawProposal({ proposalId: proposal.id }),
                  t('toast.withdrawn'),
                )
              }
            />
          ) : null}
          {showAfter ? (
            <AfterSessionBlock
              item={item}
              personName={personName}
              confirming={busy === 'confirm'}
              onConfirm={() =>
                void run(
                  'confirm',
                  () => confirmSessionHappened({ sessionId: item.id }),
                  t('toast.confirmed'),
                )
              }
              onReport={() => setDialog('report')}
            />
          ) : null}
        </div>
      ) : null}

      {expanded ? (
        <div
          id={panelId}
          className="flex flex-col gap-4 border-t border-[#2a2a2a] p-4 lg:px-6 lg:pb-6"
        >
          <div className="flex flex-col gap-1 rounded-xl bg-[#242424] p-4">
            {relative ? <p className="font-display text-l text-primary">{relative}</p> : null}
            <p className="text-base text-foreground">
              {formatRange(item.startsAt, item.endsAt, locale, viewerZone)} {zoneLabel}
            </p>
            <p className="text-tiny text-muted-foreground">
              {t('details.yourTime', { zone: viewerZone.replace(/_/g, ' ') })}
              {showTheirTime && theirZone
                ? ` · ${t('details.personTime', {
                    name: personName,
                    zone: theirZone.replace(/_/g, ' '),
                  })}: ${formatDay(item.startsAt, locale, theirZone)} · ${formatClock(item.startsAt, locale, theirZone)}–${formatClock(item.endsAt, locale, theirZone)}`
                : ''}
            </p>
          </div>

          <ul className="flex flex-wrap gap-2">
            {metaParts.map((part, index) => (
              <li
                key={part}
                className={cn(
                  'rounded-full border px-3 py-1 text-tiny',
                  index === metaParts.length - 1
                    ? 'border-primary text-primary'
                    : 'border-border text-foreground',
                )}
              >
                {part}
              </li>
            ))}
          </ul>

          <div className="flex flex-col gap-2 rounded-xl border border-[#2a2a2a] p-4">
            <p className="text-[11px] font-bold tracking-[0.3em] text-muted-foreground uppercase">
              {item.asMindsetter
                ? t('details.request', { name: personName })
                : t('details.yourRequest')}
            </p>
            <p className="text-base break-words whitespace-pre-line text-foreground">
              {item.requestMessage?.trim() || t('details.noMessage')}
            </p>
          </div>

          {status === 'requested' && item.expiresAt ? (
            <p className="text-tiny text-muted-foreground">
              {item.asMindsetter
                ? t('details.respondBy', {
                    date: `${formatDayAndClock(item.expiresAt, locale, viewerZone)} ${formatZone(item.expiresAt, locale, viewerZone)}`,
                  })
                : t('details.waitingUntil', {
                    name: personName,
                    date: `${formatDayAndClock(item.expiresAt, locale, viewerZone)} ${formatZone(item.expiresAt, locale, viewerZone)}`,
                  })}
            </p>
          ) : null}

          {item.meetUrl ? (
            <p className="text-tiny text-muted-foreground">
              {t('details.meetingLink')}:{' '}
              <a
                href={item.meetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="break-all text-primary underline-offset-2 hover:underline"
              >
                {item.meetUrl}
              </a>
            </p>
          ) : null}

          {status === 'cancelled' ? (
            <p className="text-tiny text-muted-foreground">
              {item.cancelledBy === 'me'
                ? t('details.cancelledByMe')
                : item.cancelledBy === 'team'
                  ? t('details.cancelledByTeam')
                  : t('details.cancelledByOther', { name: personName })}
            </p>
          ) : null}
          {status === 'declined' ? (
            <p className="text-tiny text-muted-foreground">
              {item.asMindsetter
                ? t('details.declinedByMe')
                : t('details.declined', { name: personName })}
            </p>
          ) : null}
          {status === 'expired' ? (
            <p className="text-tiny text-muted-foreground">{t('details.expired')}</p>
          ) : null}
          {(status === 'cancelled' || status === 'declined') && item.cancelReason ? (
            <p className="text-tiny break-words text-muted-foreground">
              {t('details.reason', { reason: item.cancelReason })}
            </p>
          ) : null}
        </div>
      ) : null}

      {isRequestForMe ? (
        <>
          <AcceptDialog
            open={dialog === 'accept'}
            onOpenChange={(open) => setDialog(open ? 'accept' : null)}
            sessionId={item.id}
            personName={personName}
            when={whenWithZone}
            defaultLink={defaultLink}
            autoMeet={autoMeet}
          />
          <ReasonDialog
            open={dialog === 'decline'}
            onOpenChange={(open) => setDialog(open ? 'decline' : null)}
            mode="decline"
            sessionId={item.id}
            personName={personName}
            when={whenWithZone}
            summary={metaParts.join(' · ')}
          />
        </>
      ) : null}

      {isUpcoming || isWaitingMine ? (
        <ReasonDialog
          open={dialog === 'cancel'}
          onOpenChange={(open) => setDialog(open ? 'cancel' : null)}
          mode={isWaitingMine ? 'cancelRequest' : 'cancelSession'}
          sessionId={item.id}
          personName={personName}
          when={whenWithZone}
          summary={metaParts.join(' · ')}
        />
      ) : null}

      {canChange ? (
        <ChangeTimeDialog
          open={dialog === 'change'}
          onOpenChange={(open) => setDialog(open ? 'change' : null)}
          sessionId={item.id}
          personName={personName}
          summary={metaParts.join(' · ')}
          mode={isRequestForMe ? 'suggest' : 'change'}
          asMindsetter={item.asMindsetter}
          bookerTimeZone={item.bookerTimeZone}
          onLeave={() => setDialog(isRequestForMe ? 'decline' : 'cancel')}
        />
      ) : null}

      {proposal && !proposal.byMe ? (
        <>
          <ProposalDialog
            open={dialog === 'proposalAccept'}
            onOpenChange={(open) => setDialog(open ? 'proposalAccept' : null)}
            proposalId={proposal.id}
            accept
            personName={personName}
            newWhen={whenOf(proposal.startsAt)}
            currentWhen={whenOf(item.startsAt)}
            isRequest={status === 'requested'}
          />
          <ProposalDialog
            open={dialog === 'proposalDecline'}
            onOpenChange={(open) => setDialog(open ? 'proposalDecline' : null)}
            proposalId={proposal.id}
            accept={false}
            personName={personName}
            newWhen={whenOf(proposal.startsAt)}
            currentWhen={whenOf(item.startsAt)}
            isRequest={status === 'requested'}
          />
        </>
      ) : null}

      {item.can.review ? (
        <ReviewDialog
          open={dialog === 'review'}
          onOpenChange={(open) => setDialog(open ? 'review' : null)}
          sessionId={item.id}
          personName={personName}
          avatarUrl={item.other.avatarUrl}
          summary={sessionSummary}
        />
      ) : null}

      {item.can.report ? (
        <ReportDialog
          open={dialog === 'report'}
          onOpenChange={(open) => setDialog(open ? 'report' : null)}
          sessionId={item.id}
          personName={personName}
          avatarUrl={item.other.avatarUrl}
          summary={sessionSummary}
        />
      ) : null}

      {isUpcoming ? (
        <TooEarlyDialog
          open={dialog === 'early'}
          onOpenChange={(open) => setDialog(open ? 'early' : null)}
          when={`${formatDay(item.startsAt, locale, viewerZone)} · ${formatClock(item.startsAt, locale, viewerZone)} ${zoneLabel}`}
        />
      ) : null}
    </li>
  );
}
