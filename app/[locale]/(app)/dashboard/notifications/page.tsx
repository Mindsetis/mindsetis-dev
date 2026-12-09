import { getTranslations, setRequestLocale } from 'next-intl/server';

import {
  NotificationsCountPill,
  type NotificationsTab,
  NotificationsView,
} from '@/components/notifications/NotificationsView';
import { redirect } from '@/i18n/navigation';
import { pageTitle } from '@/i18n/page-metadata';
import { getCurrentUser } from '@/lib/auth/guards';
import { countUnreadNotifications, listNotifications } from '@/lib/notifications/queries';

type NotificationsPageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ tab?: string | string[] }>;
};

const PAGE_SIZE = 20;

export async function generateMetadata({ params }: NotificationsPageProps) {
  const { locale } = await params;
  return pageTitle(locale, 'notifications.page');
}

/**
 * Cabinet → Notifications (Figma desktop `1644:22904`, mobile `1798:41878` / `1040:8843`).
 *
 * The first page of the active tab is read here on the server (the tab lives in `?tab=`, so a
 * reload or a shared link lands on the same list); "Load more" and read-state changes happen in
 * `NotificationsView` through the notification Server Actions. The design's fourth tab, "Events",
 * is left out — events don't exist yet.
 */
export default async function NotificationsPage({ params, searchParams }: NotificationsPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('notifications.page');

  const user = await getCurrentUser();
  if (!user) {
    redirect({ href: '/login', locale });
    return null;
  }

  const rawTab = (await searchParams).tab;
  const requested = Array.isArray(rawTab) ? rawTab[0] : rawTab;
  const tab: NotificationsTab =
    requested === 'unread' || requested === 'requests' ? requested : 'all';

  const [list, unread] = await Promise.all([
    listNotifications(user.id, { limit: PAGE_SIZE, filter: tab }),
    countUnreadNotifications(user.id),
  ]);

  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="flex items-center gap-3 font-display text-[24px] font-normal text-foreground lg:text-m">
          {t('title')}
          <NotificationsCountPill initialUnread={unread} />
        </h2>
        <p className="w-full text-tiny text-muted-foreground lg:w-auto">{t('subtitle')}</p>
      </div>

      <NotificationsView
        key={tab}
        tab={tab}
        initialItems={list.items}
        initialHasMore={list.hasMore}
        initialUnread={unread}
      />
    </section>
  );
}
