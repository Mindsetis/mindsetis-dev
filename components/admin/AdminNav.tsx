'use client';

import {
  ArrowDownUp,
  CalendarClock,
  Flag,
  History,
  Inbox,
  LayoutDashboard,
  Mail,
  Megaphone,
  PanelsTopLeft,
  ShieldCheck,
  Star,
  UserCheck,
  Users,
} from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';

import { Link, usePathname } from '@/i18n/navigation';
import { staffCan, type StaffPermission } from '@/lib/admin/permissions';
import { cn } from '@/lib/utils';

/** `permission`: the team permission that opens the page (`lib/admin/permissions.ts`). */
const ITEMS = [
  {
    href: '/admin',
    key: 'overview',
    exact: true,
    Icon: LayoutDashboard,
    permission: 'admin.access',
  },
  { href: '/admin/users', key: 'users', exact: false, Icon: Users, permission: 'users.view' },
  // Same page as Users with the "waiting" filter on (the active state below tells them apart).
  {
    href: '/admin/users?review=pending',
    key: 'review',
    exact: false,
    Icon: UserCheck,
    permission: 'users.view',
  },
  {
    href: '/admin/ambassadors',
    key: 'ambassadors',
    exact: false,
    Icon: Megaphone,
    permission: 'requests.manage',
  },
  {
    href: '/admin/sessions',
    key: 'sessions',
    exact: false,
    Icon: CalendarClock,
    permission: 'sessions.view',
  },
  { href: '/admin/reports', key: 'reports', exact: false, Icon: Flag, permission: 'sessions.view' },
  { href: '/admin/reviews', key: 'reviews', exact: false, Icon: Star, permission: 'sessions.view' },
  {
    href: '/admin/requests',
    key: 'requests',
    exact: false,
    Icon: Inbox,
    permission: 'requests.manage',
  },
  {
    href: '/admin/contacts',
    key: 'contacts',
    exact: false,
    Icon: Mail,
    permission: 'contacts.view',
  },
  { href: '/admin/home', key: 'home', exact: false, Icon: PanelsTopLeft, permission: 'site.edit' },
  {
    href: '/admin/catalog-order',
    key: 'catalogOrder',
    exact: false,
    Icon: ArrowDownUp,
    permission: 'site.edit',
  },
  { href: '/admin/audit', key: 'audit', exact: false, Icon: History, permission: 'audit.view' },
] as const satisfies readonly {
  href: string;
  key: string;
  exact: boolean;
  Icon: unknown;
  permission: StaffPermission;
}[];

type NavKey = (typeof ITEMS)[number]['key'];

/**
 * Sections of the menu (owner's ask, 01.12.2026: "group it so new sections don't pile up"). A new
 * admin page goes into the section it belongs to — events next to sessions, payments into a new
 * "Money" section — instead of the end of one long list. `null` = no heading (Overview).
 */
const GROUPS: {
  key: 'people' | 'sessions' | 'inbound' | 'site' | 'system' | null;
  items: NavKey[];
}[] = [
  { key: null, items: ['overview'] },
  { key: 'people', items: ['users', 'review', 'ambassadors'] },
  { key: 'sessions', items: ['sessions', 'reports', 'reviews'] },
  { key: 'inbound', items: ['requests', 'contacts'] },
  { key: 'site', items: ['home', 'catalogOrder'] },
  { key: 'system', items: ['audit'] },
];

const BY_KEY = Object.fromEntries(ITEMS.map((item) => [item.key, item])) as Record<
  NavKey,
  (typeof ITEMS)[number]
>;

export type AdminNavBadges = Partial<Record<NavKey, number>>;

/**
 * Admin panel navigation — a vertical list beside the content from `lg`, a horizontally
 * scrolling row above it on smaller screens. Items that hold something waiting for a decision
 * carry a count (`badges`, computed by the admin layout). Only the items the viewer's team role
 * can open are shown (`role`; sections left empty disappear). No Figma for the back office — built
 * on the site tokens (agreed with the client, October 2026).
 */
export function AdminNav({ badges = {}, role }: { badges?: AdminNavBadges; role: string | null }) {
  const t = useTranslations('admin.nav');
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const reviewOn = searchParams.get('review') === 'pending';

  const groups = GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((navKey) => staffCan(role, BY_KEY[navKey].permission)),
  })).filter((group) => group.items.length > 0);

  return (
    <nav
      aria-label={t('label')}
      className="lg:sticky lg:top-[112px] lg:w-[240px] lg:shrink-0 lg:self-start"
    >
      <p className="mb-4 hidden items-center gap-2 text-[11px] font-bold tracking-[0.2em] text-muted-foreground uppercase lg:flex">
        <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
        {t('title')}
      </p>
      {/* Phones/tablets: one scrolling row, sections split by a thin divider. From lg: a column
          with a small heading per section. */}
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:-mx-6 sm:px-6 lg:mx-0 lg:flex-col lg:gap-5 lg:overflow-visible lg:px-0 [&::-webkit-scrollbar]:hidden">
        {groups.map((group, index) => {
          const headingId = group.key ? `admin-nav-${group.key}` : undefined;
          return (
            <div
              key={group.key ?? 'top'}
              role={group.key ? 'group' : undefined}
              aria-labelledby={headingId}
              className={cn(
                'flex shrink-0 gap-2 lg:flex-col lg:gap-1',
                index > 0 && 'border-l border-white/[0.08] pl-2 lg:border-0 lg:pl-0',
              )}
            >
              {group.key ? (
                <p
                  id={headingId}
                  className="hidden px-3.5 pb-1 text-[10px] font-bold tracking-[0.18em] text-muted-foreground/70 uppercase lg:block"
                >
                  {t(`groups.${group.key}`)}
                </p>
              ) : null}
              <ul className="flex gap-2 lg:flex-col lg:gap-1">
                {group.items.map((navKey) => {
                  const { href, key, exact, Icon } = BY_KEY[navKey];
                  // "Profile review" is the Users page with a filter: only one of the two is current.
                  const active =
                    key === 'review'
                      ? pathname === '/admin/users' && reviewOn
                      : key === 'users'
                        ? pathname.startsWith('/admin/users') &&
                          !(pathname === '/admin/users' && reviewOn)
                        : exact
                          ? pathname === href
                          : pathname.startsWith(href);
                  const count = badges[key] ?? 0;
                  return (
                    <li key={href} className="shrink-0">
                      <Link
                        href={href}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'relative flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium whitespace-nowrap transition-colors lg:whitespace-normal outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          active
                            ? 'bg-gradient-to-r from-primary/[0.22] to-primary/[0.04] text-foreground ring-1 ring-primary/30'
                            : 'text-muted-foreground ring-1 ring-white/[0.06] hover:bg-white/[0.05] hover:text-foreground lg:ring-0',
                        )}
                      >
                        {active ? (
                          <span
                            aria-hidden="true"
                            className="absolute top-2 bottom-2 left-0 hidden w-[3px] rounded-full bg-[image:var(--gradient-primary)] lg:block"
                          />
                        ) : null}
                        <Icon
                          className={cn(
                            'size-[18px] shrink-0',
                            active ? 'text-primary' : 'opacity-80',
                          )}
                          aria-hidden="true"
                        />
                        <span className="flex-1 lg:leading-snug">{t(key)}</span>
                        {count > 0 ? (
                          <span
                            className="rounded-full bg-[#f5b74f] px-2 py-0.5 text-[11px] font-bold text-black"
                            aria-label={t('badge', { count })}
                          >
                            {count}
                          </span>
                        ) : null}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </nav>
  );
}
