'use client';

import { BadgeCheck, Bell, CheckCircle2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { useNow } from '@/components/bookings/booking-time';
import { GuardedLink } from '@/components/dashboard/GuardedLink';
import { AccountAvatar } from '@/components/layout/AccountAvatar';
import {
  NotificationText,
  useNotificationParts,
} from '@/components/notifications/NotificationText';
import { Button } from '@/components/ui/button';
import { notificationHref, type NotificationItem } from '@/lib/notifications/types';
import { cn } from '@/lib/utils';

type NotificationRowProps = {
  item: NotificationItem;
  /** `dropdown`: a row of the bell's panel. `page`: a row / card of the Notifications page. */
  variant: 'dropdown' | 'page';
  /** Marks this notification read (optimistic, owned by the parent list). */
  onRead: (id: string) => void;
  /** Called after any navigation click, e.g. to close the dropdown. */
  onNavigate?: () => void;
};

/** Session length used when the payload carries no `endsAt`. */
const DEFAULT_SESSION_MS = 60 * 60 * 1000;

/**
 * One notification (Figma `1089:10418` dropdown row / `1644:22904` page row / `1798:41878` mobile
 * card): avatar of the other person, the shared text block, an unread dot, and inline actions.
 *
 * The sentence is a stretched link over the whole row; the action buttons sit above it
 * (`relative z-10`) so they stay separately clickable and keyboard-reachable. Opening anything
 * marks the notification read. Inline Accept / Decline appear only while the request is still
 * open (live `state` from the server); once it was answered, cancelled or expired, a small label
 * says what happened instead.
 */
export function NotificationRow({ item, variant, onRead, onNavigate }: NotificationRowProps) {
  const t = useTranslations('notifications');
  const now = useNow();
  const parts = useNotificationParts(item);
  if (!parts) return null;

  const unread = item.readAt === null;
  const other = item.payload.other;
  const href = notificationHref(item);

  const open = () => {
    if (unread) onRead(item.id);
    onNavigate?.();
  };

  const startsAt = item.payload.startsAt ? Date.parse(item.payload.startsAt) : null;
  const endsAt = item.payload.endsAt
    ? Date.parse(item.payload.endsAt)
    : startsAt !== null
      ? startsAt +
        (item.payload.durationMin ? item.payload.durationMin * 60_000 : DEFAULT_SESSION_MS)
      : null;
  const canJoin = item.type === 'session_starts_soon' && now > 0 && endsAt !== null && now < endsAt;
  // Accept / Decline only while the request is really still open (live state from the server;
  // without it — older client data — fall back to "unread").
  const canAnswer =
    item.type === 'session_request' && (item.state ? item.state.actionable : unread);
  const outcome = item.state && !item.state.actionable ? item.state.outcome : null;

  const actionClass = cn(
    'h-10 px-5',
    variant === 'page' && 'max-lg:h-12 max-lg:flex-1',
    variant === 'dropdown' && 'rounded-[10px]',
  );

  return (
    <li
      className={cn(
        'relative flex gap-3 p-4 transition-colors hover:bg-white/[0.04]',
        variant === 'page' && 'max-lg:rounded-2xl max-lg:border max-lg:bg-card lg:px-5',
        variant === 'page' && (unread ? 'max-lg:border-primary' : 'max-lg:border-[#2a2a2a]'),
        unread && 'bg-white/[0.05]',
      )}
    >
      {other ? (
        <AccountAvatar
          avatarUrl={other.avatarUrl ?? null}
          displayName={other.name}
          className="size-10 shrink-0 text-sm"
        />
      ) : (
        <span
          aria-hidden="true"
          className="flex size-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-foreground"
        >
          {item.type === 'profile_verified' || item.type === 'profile_approved' ? (
            <BadgeCheck className="size-5 text-success" />
          ) : (
            <Bell className="size-5" />
          )}
        </span>
      )}

      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <GuardedLink
          href={href}
          onClick={open}
          className="rounded-md outline-none after:absolute after:inset-0 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <NotificationText parts={parts} />
          {unread ? <span className="sr-only">{t('item.unread')}</span> : null}
        </GuardedLink>

        {outcome ? (
          <span
            className={cn(
              'inline-flex w-fit items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs',
              outcome === 'accepted'
                ? 'border-success/60 text-success'
                : 'border-white/15 text-muted-foreground',
            )}
          >
            {outcome === 'accepted' ? (
              <CheckCircle2 className="size-3.5" aria-hidden="true" />
            ) : null}
            {t(`state.${outcome}`)}
          </span>
        ) : null}

        {canAnswer || canJoin ? (
          <div className="relative z-10 flex flex-wrap gap-2">
            {canAnswer ? (
              <>
                <Button asChild size="sm" className={actionClass}>
                  <GuardedLink href={notificationHref(item, 'accept')} onClick={open}>
                    {t('actions.accept')}
                  </GuardedLink>
                </Button>
                <Button asChild size="sm" variant="outline" className={actionClass}>
                  <GuardedLink href={notificationHref(item, 'decline')} onClick={open}>
                    {t('actions.decline')}
                  </GuardedLink>
                </Button>
              </>
            ) : (
              <Button asChild size="sm" className={cn(actionClass, 'max-lg:flex-none')}>
                <GuardedLink href={href} onClick={open}>
                  {t('actions.joinCall')}
                </GuardedLink>
              </Button>
            )}
          </div>
        ) : null}
      </div>

      {unread ? (
        <span
          aria-hidden="true"
          className="mt-1.5 size-2 shrink-0 self-start rounded-full bg-primary"
        />
      ) : null}
    </li>
  );
}
