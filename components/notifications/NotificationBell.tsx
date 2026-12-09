'use client';

import { Bell } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';

import { GuardedLink } from '@/components/dashboard/GuardedLink';
import { NotificationRow } from '@/components/notifications/NotificationRow';
import { setUnreadCount, useUnreadCount } from '@/components/notifications/unread-store';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  fetchNotifications,
  fetchUnreadNotificationCount,
  markNotificationsRead,
} from '@/lib/notifications/actions';
import type { NotificationItem } from '@/lib/notifications/types';
import { cn } from '@/lib/utils';

/** How often the unread count is refreshed while the tab is visible. */
const POLL_MS = 60_000;
const DROPDOWN_LIMIT = 8;

type Status = 'idle' | 'loading' | 'ready' | 'error';

type NotificationBellProps = {
  /** Unread count read by the server header — the value until the first refresh. */
  initialUnread: number;
  className?: string;
};

/**
 * Header bell (Figma header of `1644:22904`, dropdown `1089:10418`): an icon button with an unread
 * dot; opening it loads the latest notifications into a popover panel.
 *
 * The count is refreshed every 60 s while the tab is visible (and right when it becomes visible
 * again). This component is mounted at every width — phones hide the button itself and reach the
 * same list through the account sheet — so the poll keeps the shared count (`unread-store`) fresh
 * for the avatar dot and the sheet / sidebar badges as well.
 */
export function NotificationBell({ initialUnread, className }: NotificationBellProps) {
  const t = useTranslations('notifications');
  const unread = useUnreadCount(initialUnread);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status>('idle');
  const [items, setItems] = useState<NotificationItem[]>([]);
  const requestId = useRef(0);
  const unreadRef = useRef(unread);
  useEffect(() => {
    unreadRef.current = unread;
  }, [unread]);

  useEffect(() => {
    let timer: number | undefined;
    const refresh = async () => {
      if (document.visibilityState !== 'visible') return;
      const result = await fetchUnreadNotificationCount({});
      if (result.ok) setUnreadCount(result.data.unread);
    };
    const start = () => {
      window.clearInterval(timer);
      timer = window.setInterval(refresh, POLL_MS);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void refresh();
        start();
      } else {
        window.clearInterval(timer);
      }
    };
    start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setStatus('loading');
    const result = await fetchNotifications({ limit: DROPDOWN_LIMIT, filter: 'all' });
    if (id !== requestId.current) return;
    if (!result.ok) {
      setStatus('error');
      return;
    }
    setItems(result.data.items);
    setUnreadCount(result.data.unread);
    setStatus('ready');
  }, []);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) void load();
  };

  const handleRead = useCallback((id: string) => {
    setItems((current) =>
      current.map((item) =>
        item.id === id && item.readAt === null
          ? { ...item, readAt: new Date().toISOString() }
          : item,
      ),
    );
    void markNotificationsRead({ ids: [id] }).then((result) => {
      if (!result.ok) return;
      void fetchUnreadNotificationCount({}).then((count) => {
        if (count.ok) setUnreadCount(count.data.unread);
      });
    });
    // Optimistic: the poll / follow-up fetch above corrects it if the call failed.
    setUnreadCount(Math.max(0, unreadRef.current - 1));
  }, []);

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={unread > 0 ? t('bell.labelUnread', { count: unread }) : t('bell.label')}
          className={cn(
            'relative inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-foreground outline-none transition-colors hover:bg-white/[0.06] focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-white/[0.06]',
            className,
          )}
        >
          <Bell className="size-6" aria-hidden="true" />
          {unread > 0 ? (
            <span
              aria-hidden="true"
              className="absolute top-2.5 right-2.5 size-2.5 rounded-full bg-primary ring-2 ring-card"
            />
          ) : null}
        </button>
      </PopoverTrigger>

      <PopoverContent
        align="end"
        sideOffset={8}
        collisionPadding={16}
        aria-label={t('dropdown.title')}
        className="flex max-h-[min(640px,calc(100vh-112px))] w-[420px] max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-[14px] border-[#2a2a2a] bg-card shadow-[0_24px_60px_rgba(0,0,0,0.55)]"
      >
        <div className="flex items-center gap-2 border-b border-[#2a2a2a] px-5 py-4">
          <h2 className="font-display text-[22px] leading-none font-normal text-foreground">
            {t('dropdown.title')}
          </h2>
          {unread > 0 ? (
            <span className="rounded-[4px] bg-primary px-1.5 py-0.5 text-[11px] leading-none font-medium text-primary-foreground">
              {unread}
            </span>
          ) : null}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto" aria-busy={status === 'loading'}>
          {status === 'ready' && items.length > 0 ? (
            <ul className="divide-y divide-[#2a2a2a]">
              {items.map((item) => (
                <NotificationRow
                  key={item.id}
                  item={item}
                  variant="dropdown"
                  onRead={handleRead}
                  onNavigate={() => setOpen(false)}
                />
              ))}
            </ul>
          ) : null}

          {status === 'ready' && items.length === 0 ? (
            <div className="flex flex-col items-center gap-1 px-5 py-10 text-center">
              <p className="text-base font-bold text-foreground">{t('dropdown.empty.title')}</p>
              <p className="text-tiny text-muted-foreground">{t('dropdown.empty.body')}</p>
            </div>
          ) : null}

          {status === 'loading' || status === 'idle' ? (
            <div role="status" className="flex flex-col gap-4 px-5 py-4">
              <span className="sr-only">{t('dropdown.loading')}</span>
              {Array.from({ length: 3 }, (_, index) => (
                <div key={index} aria-hidden="true" className="flex gap-3">
                  <div className="size-10 shrink-0 animate-pulse rounded-full bg-white/10" />
                  <div className="flex flex-1 flex-col gap-2 pt-1">
                    <div className="h-3 w-1/3 animate-pulse rounded bg-white/10" />
                    <div className="h-4 w-4/5 animate-pulse rounded bg-white/10" />
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {status === 'error' ? (
            <p role="alert" className="px-5 py-8 text-center text-tiny text-error">
              {t('dropdown.error')}
            </p>
          ) : null}
        </div>

        <GuardedLink
          href="/dashboard/notifications"
          onClick={() => setOpen(false)}
          className="border-t border-[#2a2a2a] px-5 py-4 text-center text-tiny text-primary outline-none transition-colors hover:bg-white/[0.04] hover:text-primary-hover focus-visible:bg-white/[0.06]"
        >
          {t('dropdown.seeAll')}
        </GuardedLink>
      </PopoverContent>
    </Popover>
  );
}
