import {
  BadgeCheck,
  Ban,
  CircleCheck,
  EyeOff,
  Inbox,
  LayoutDashboard,
  Megaphone,
  MessageSquareText,
  Newspaper,
  Sparkles,
  Tag,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import type { ReactNode } from 'react';

import { AuditList } from '@/components/admin/AuditList';
import {
  ADMIN_PANEL,
  AdminPageHeader,
  AdminSectionTitle,
  IconChip,
  type PillTone,
} from '@/components/admin/ui';
import { Link } from '@/i18n/navigation';
import { getViewerRole } from '@/lib/admin/access';
import { staffCan, type StaffPermission } from '@/lib/admin/permissions';
import { getAdminOverview, listAuditEntries } from '@/lib/admin/queries';
import { cn } from '@/lib/utils';

type AdminOverviewPageProps = { params: Promise<{ locale: string }> };

type Card = {
  label: string;
  value: number;
  href: string;
  icon: ReactNode;
  tone: PillTone;
  /** Attention cards: highlighted while there is something to decide, "All clear" at zero. */
  attention?: boolean;
  /** The team permission that opens the page behind the card; without it the card is hidden. */
  permission: StaffPermission;
};

/**
 * Admin overview: what waits for a decision first (highlighted), then how the community grows,
 * then the contact lists. Every number links to the list behind it.
 */
export default async function AdminOverviewPage({ params }: AdminOverviewPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('admin.overview');
  const tAdmin = await getTranslations('admin');
  const [overview, recent, role] = await Promise.all([
    getAdminOverview(),
    listAuditEntries({ limit: 8 }),
    getViewerRole(),
  ]);

  const attention: Card[] = [
    {
      label: t('pendingCatalogReview'),
      value: overview.pendingCatalogReview,
      href: '/admin/users?review=pending',
      icon: <UserCheck />,
      tone: 'warning',
      attention: true,
      permission: 'users.view',
    },
    {
      label: t('newAmbassadors'),
      value: overview.newAmbassadorApplications,
      href: '/admin/ambassadors?status=new',
      icon: <Megaphone />,
      tone: 'warning',
      attention: true,
      permission: 'requests.manage',
    },
    {
      label: t('newRequests'),
      value: overview.newCatalogRequests,
      href: '/admin/requests?status=new',
      icon: <MessageSquareText />,
      tone: 'warning',
      attention: true,
      permission: 'requests.manage',
    },
    {
      label: t('pendingIndustries'),
      value: overview.pendingIndustries,
      href: '/admin/users?industry=pending',
      icon: <Tag />,
      tone: 'warning',
      attention: true,
      permission: 'users.view',
    },
    {
      label: t('unpublished'),
      value: overview.unpublishedMindsetters,
      href: '/admin/users?type=mindsetter&published=no',
      icon: <EyeOff />,
      tone: 'warning',
      attention: true,
      permission: 'users.view',
    },
    {
      label: t('blocked'),
      value: overview.blocked,
      href: '/admin/users?blocked=yes',
      icon: <Ban />,
      tone: 'danger',
      permission: 'users.view',
    },
  ];
  const people: Card[] = [
    {
      label: t('members'),
      value: overview.members,
      href: '/admin/users?type=member',
      icon: <Users />,
      tone: 'info',
      permission: 'users.view',
    },
    {
      label: t('mindsetters'),
      value: overview.mindsetters,
      href: '/admin/users?type=mindsetter',
      icon: <Sparkles />,
      tone: 'info',
      permission: 'users.view',
    },
    {
      label: t('newThisWeek'),
      value: overview.newThisWeek,
      href: '/admin/users',
      icon: <UserPlus />,
      tone: 'info',
      permission: 'users.view',
    },
    {
      label: t('verified'),
      value: overview.verified,
      href: '/admin/users?verification=verified',
      icon: <BadgeCheck />,
      tone: 'success',
      permission: 'users.view',
    },
  ];
  const contacts: Card[] = [
    {
      label: t('leads'),
      value: overview.leads,
      href: '/admin/contacts#leads',
      icon: <Inbox />,
      tone: 'muted',
      permission: 'contacts.view',
    },
    {
      label: t('newsletter'),
      value: overview.newsletter,
      href: '/admin/contacts#newsletter',
      icon: <Newspaper />,
      tone: 'muted',
      permission: 'contacts.view',
    },
    {
      label: t('waitlist'),
      value: overview.waitlist,
      href: '/admin/contacts#waitlist',
      icon: <Inbox />,
      tone: 'muted',
      permission: 'contacts.view',
    },
  ];

  const renderCard = (card: Card) => {
    const waiting = card.attention && card.value > 0;
    const clear = card.attention && card.value === 0;
    return (
      <li key={card.label}>
        <Link
          href={card.href}
          className={cn(
            ADMIN_PANEL,
            'group flex h-full flex-col gap-4 p-5 outline-none transition-all hover:-translate-y-0.5 hover:ring-white/20 focus-visible:ring-2 focus-visible:ring-ring',
            waiting && 'bg-gradient-to-br from-[#f5b74f]/[0.12] to-transparent ring-[#f5b74f]/40',
          )}
        >
          <div className="flex items-start justify-between gap-3">
            <IconChip tone={clear ? 'success' : card.tone}>
              {clear ? <CircleCheck /> : card.icon}
            </IconChip>
            {waiting ? (
              <span className="rounded-full bg-[#f5b74f] px-2.5 py-1 text-[11px] font-bold text-black">
                {t('review')} →
              </span>
            ) : null}
          </div>
          <div className="flex flex-col gap-1">
            <span
              className={cn(
                'font-display text-[40px] leading-none',
                waiting ? 'text-[#f5b74f]' : clear ? 'text-muted-foreground' : 'text-foreground',
              )}
            >
              {card.value}
            </span>
            <span className="text-sm text-muted-foreground">
              {card.label}
              {clear ? <span className="text-success"> · {t('allClear')}</span> : null}
            </span>
          </div>
        </Link>
      </li>
    );
  };

  const grid = 'grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4';
  // A card the viewer's team role can't open isn't shown (and a section left empty goes with it).
  const visible = (cards: Card[]) => cards.filter((card) => staffCan(role, card.permission));
  const attentionCards = visible(attention);
  const peopleCards = visible(people);
  const contactCards = visible(contacts);
  const canSeeLog = staffCan(role, 'audit.view');

  return (
    <div className="flex flex-col gap-10">
      <AdminPageHeader
        title={t('title')}
        description={t('description')}
        icon={<LayoutDashboard />}
      />

      {attentionCards.length > 0 ? (
        <section className="flex flex-col gap-4">
          <AdminSectionTitle>{t('groups.attention')}</AdminSectionTitle>
          <ul className={grid}>{attentionCards.map(renderCard)}</ul>
        </section>
      ) : null}

      {peopleCards.length > 0 ? (
        <section className="flex flex-col gap-4">
          <AdminSectionTitle>{t('groups.people')}</AdminSectionTitle>
          <ul className={grid}>{peopleCards.map(renderCard)}</ul>
        </section>
      ) : null}

      {contactCards.length > 0 ? (
        <section className="flex flex-col gap-4">
          <AdminSectionTitle>{t('groups.contacts')}</AdminSectionTitle>
          <ul className={grid}>{contactCards.map(renderCard)}</ul>
        </section>
      ) : null}

      {canSeeLog ? (
        <section className="flex flex-col gap-4">
          <div className="flex items-baseline justify-between gap-4">
            <AdminSectionTitle>{t('recent')}</AdminSectionTitle>
            <Link href="/admin/audit" className="text-sm text-primary hover:underline">
              {t('viewAll')} →
            </Link>
          </div>
          <AuditList entries={recent} locale={locale} />
          <p className="text-tiny text-muted-foreground">{tAdmin('timezoneNote')}</p>
        </section>
      ) : null}
    </div>
  );
}
