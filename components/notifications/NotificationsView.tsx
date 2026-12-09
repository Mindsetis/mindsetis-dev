'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState, useTransition } from 'react';

import { useNow, useViewerTimeZone } from '@/components/bookings/booking-time';
import { groupOf, type NotificationGroup } from '@/components/notifications/notification-format';
import { NotificationRow } from '@/components/notifications/NotificationRow';
import { setUnreadCount, useUnreadCount } from '@/components/notifications/unread-store';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import {
  fetchNotifications,
  fetchUnreadNotificationCount,
  markNotificationsRead,
} from '@/lib/notifications/actions';
import type { NotificationItem } from '@/lib/notifications/types';
import { cn } from '@/lib/utils';

export type NotificationsTab = 'all' | 'unread' | 'requests';
const TABS: NotificationsTab[] = ['all', 'unread', 'requests'];
const PAGE_SIZE = 20;
const GROUPS: NotificationGroup[] = ['today', 'yesterday', 'earlier'];

/** Count pill next to the page title (mobile frame `1798:41878`); hidden at 0. */
export function NotificationsCountPill({ initialUnread }: { initialUnread: number }) {
  const t = useTranslations('dashboard.nav');
  const unread = useUnreadCount(initialUnread);
  if (unread <= 0) return null;
  return (
    <>
      <span
        aria-hidden="true"
        className="rounded-[4px] bg-primary px-1.5 py-0.5 text-[11px] leading-none font-medium text-primary-foreground"
      >
        {unread}
      </span>
      <span className="sr-only">{t('notificationsBadge', { count: unread })}</span>
    </>
  );
}

type NotificationsViewProps = {
  tab: NotificationsTab;
  initialItems: NotificationItem[];
  initialHasMore: boolean;
  initialUnread: number;
};

/**
 * The Notifications page body (Figma `1644:22904` desktop, `1798:41878` / `1040:8843` mobile):
 * tabs + "Mark all as read", then the list grouped by day in the VIEWER's zone, "Load more" below.
 * The first page comes from the server; later pages and read-state changes go through the
 * notification Server Actions. Switching tab is a navigation (the tab lives in the URL), so this
 * component is re-keyed per tab by the page and starts from fresh server data.
 */
export function NotificationsView({
  tab,
  initialItems,
  initialHasMore,
  initialUnread,
}: NotificationsViewProps) {
  const t = useTranslations('notifications');
  const timeZone = useViewerTimeZone();
  const now = useNow();
  const unread = useUnreadCount(initialUnread);
  const [items, setItems] = useState(initialItems);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [error, setError] = useState(false);
  const [loadingMore, startLoadMore] = useTransition();
  const [markingAll, startMarkAll] = useTransition();

  const tabLabel: Record<NotificationsTab, string> = {
    all: t('page.tabs.all'),
    unread: t('page.tabs.unread'),
    requests: t('page.tabs.requests'),
  };

  const syncCount = useCallback(async () => {
    const result = await fetchUnreadNotificationCount({});
    if (result.ok) setUnreadCount(result.data.unread);
  }, []);

  const handleRead = useCallback(
    (id: string) => {
      setItems((current) =>
        current.map((item) =>
          item.id === id && item.readAt === null
            ? { ...item, readAt: new Date().toISOString() }
            : item,
        ),
      );
      void markNotificationsRead({ ids: [id] }).then(() => syncCount());
    },
    [syncCount],
  );

  const handleMarkAll = () => {
    startMarkAll(async () => {
      const result = await markNotificationsRead({});
      if (!result.ok) {
        setError(true);
        return;
      }
      setError(false);
      const readAt = new Date().toISOString();
      setItems((current) => current.map((item) => ({ ...item, readAt: item.readAt ?? readAt })));
      setUnreadCount(0);
    });
  };

  const handleLoadMore = () => {
    const last = items[items.length - 1];
    if (!last) return;
    startLoadMore(async () => {
      const result = await fetchNotifications({
        limit: PAGE_SIZE,
        filter: tab,
        before: last.createdAt,
        beforeId: last.id,
      });
      if (!result.ok) {
        setError(true);
        return;
      }
      setError(false);
      setItems((current) => {
        const known = new Set(current.map((item) => item.id));
        return [...current, ...result.data.items.filter((item) => !known.has(item.id))];
      });
      setHasMore(result.data.hasMore);
      setUnreadCount(result.data.unread);
    });
  };

  const grouped = useMemo(() => {
    const byGroup: Record<NotificationGroup, NotificationItem[]> = {
      today: [],
      yesterday: [],
      earlier: [],
    };
    for (const item of items) {
      // `now` is 0 during SSR / hydration — everything lands in "Today" until the real clock is
      // known, instead of dumping the whole list into "Earlier" for a frame.
      byGroup[now ? groupOf(item.createdAt, now, timeZone) : 'today'].push(item);
    }
    return byGroup;
  }, [items, now, timeZone]);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <nav
          aria-label={t('page.tabsLabel')}
          className="-mx-4 max-w-full overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden"
        >
          <ul className="flex w-max gap-2 lg:w-auto lg:gap-8">
            {TABS.map((key) => {
              const active = key === tab;
              return (
                <li key={key}>
                  <Link
                    href={
                      key === 'all'
                        ? '/dashboard/notifications'
                        : `/dashboard/notifications?tab=${key}`
                    }
                    aria-current={active ? 'page' : undefined}
                    scroll={false}
                    className={cn(
                      'inline-flex items-center rounded-full border px-4 py-2 text-base whitespace-nowrap transition-colors',
                      'lg:rounded-none lg:border-0 lg:border-b-2 lg:px-1 lg:pb-2',
                      active
                        ? 'border-primary bg-primary text-primary-foreground lg:border-primary lg:bg-transparent lg:text-foreground'
                        : 'border-border text-muted-foreground hover:text-foreground lg:border-transparent',
                    )}
                  >
                    {tabLabel[key]}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <Button
          type="button"
          variant="link"
          onClick={handleMarkAll}
          disabled={unread === 0 || markingAll}
          className="h-auto text-tiny"
        >
          {t('page.markAllRead')}
        </Button>
      </div>

      {error ? (
        <p role="alert" className="text-tiny text-error">
          {t('page.error')}
        </p>
      ) : null}

      {items.length === 0 ? (
        <div className="flex flex-col items-center gap-1 rounded-2xl border border-[#2a2a2a] px-5 py-14 text-center">
          <p className="text-base font-bold text-foreground">{t(`page.empty.${tab}.title`)}</p>
          <p className="text-tiny text-muted-foreground">{t(`page.empty.${tab}.body`)}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-6 lg:gap-0 lg:overflow-hidden lg:rounded-2xl lg:border lg:border-[#2a2a2a] lg:bg-card">
          {GROUPS.filter((group) => grouped[group].length > 0).map((group) => (
            <section
              key={group}
              aria-label={t(`page.groups.${group}`)}
              className="flex flex-col gap-3 lg:gap-0 lg:border-t lg:border-[#2a2a2a] lg:first:border-t-0"
            >
              <h3 className="text-[11px] font-bold tracking-[0.3em] text-muted-foreground uppercase lg:bg-card lg:px-5 lg:py-3.5">
                {t(`page.groups.${group}`)}
              </h3>
              <ul className="flex flex-col gap-3 lg:gap-0 lg:divide-y lg:divide-[#2a2a2a]">
                {grouped[group].map((item) => (
                  <NotificationRow key={item.id} item={item} variant="page" onRead={handleRead} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {hasMore ? (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            onClick={handleLoadMore}
            loading={loadingMore}
            className="w-full sm:w-auto"
          >
            {t('page.loadMore')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
