'use client';

import {
  History,
  Inbox,
  LayoutDashboard,
  Mail,
  Megaphone,
  PanelsTopLeft,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Link, usePathname } from '@/i18n/navigation';
import { cn } from '@/lib/utils';

const ITEMS = [
  { href: '/admin', key: 'overview', exact: true, Icon: LayoutDashboard },
  { href: '/admin/users', key: 'users', exact: false, Icon: Users },
  { href: '/admin/ambassadors', key: 'ambassadors', exact: false, Icon: Megaphone },
  { href: '/admin/requests', key: 'requests', exact: false, Icon: Inbox },
  { href: '/admin/contacts', key: 'contacts', exact: false, Icon: Mail },
  { href: '/admin/home', key: 'home', exact: false, Icon: PanelsTopLeft },
  { href: '/admin/audit', key: 'audit', exact: false, Icon: History },
] as const;

export type AdminNavBadges = Partial<Record<(typeof ITEMS)[number]['key'], number>>;

/**
 * Admin panel navigation — a vertical list beside the content from `lg`, a horizontally
 * scrolling row above it on smaller screens. Items that hold something waiting for a decision
 * carry a count (`badges`, computed by the admin layout). No Figma for the back office — built
 * on the site tokens (agreed with the client, October 2026).
 */
export function AdminNav({ badges = {} }: { badges?: AdminNavBadges }) {
  const t = useTranslations('admin.nav');
  const pathname = usePathname();

  return (
    <nav
      aria-label={t('label')}
      className="lg:sticky lg:top-[112px] lg:w-[240px] lg:shrink-0 lg:self-start"
    >
      <p className="mb-4 hidden items-center gap-2 text-[11px] font-bold tracking-[0.2em] text-muted-foreground uppercase lg:flex">
        <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
        {t('title')}
      </p>
      <ul className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:-mx-6 sm:px-6 lg:mx-0 lg:flex-col lg:gap-1 lg:overflow-visible lg:px-0 [&::-webkit-scrollbar]:hidden">
        {ITEMS.map(({ href, key, exact, Icon }) => {
          const active = exact ? pathname === href : pathname.startsWith(href);
          const count = badges[key] ?? 0;
          return (
            <li key={href} className="shrink-0">
              <Link
                href={href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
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
                  className={cn('size-[18px] shrink-0', active ? 'text-primary' : 'opacity-80')}
                  aria-hidden="true"
                />
                <span className="flex-1">{t(key)}</span>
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
    </nav>
  );
}
