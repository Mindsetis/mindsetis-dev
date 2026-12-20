import { ArrowLeft, ExternalLink, History, IdCard, PencilLine, UserRound } from 'lucide-react';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { z } from 'zod';

import { AdminUserActions } from '@/components/admin/AdminUserActions';
import { AuditList } from '@/components/admin/AuditList';
import { ADMIN_PANEL, AdminPanelHeading } from '@/components/admin/ui';
import { UserStatusBadges } from '@/components/admin/UserStatusBadges';
import { AccountAvatar } from '@/components/layout/AccountAvatar';
import { resolveLanguageText, resolveLocationText } from '@/components/profile/MemberProfileView';
import { Link } from '@/i18n/navigation';
import { getViewerRole } from '@/lib/admin/access';
import { adminDisplayName, formatAdminDate } from '@/lib/admin/format';
import { staffCan } from '@/lib/admin/permissions';
import { getAdminUser, listAuditEntries } from '@/lib/admin/queries';
import { getCurrentUser } from '@/lib/auth/guards';
import { getIndustryLabelMap } from '@/lib/constants/catalog-labels';
import { cn } from '@/lib/utils';

type AdminUserPageProps = { params: Promise<{ locale: string; id: string }> };

type Field = { label: string; value: string | null; wide?: boolean };

/** One person in the back office: everything the team needs to decide, and the switches. */
export default async function AdminUserPage({ params }: AdminUserPageProps) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  if (!z.string().uuid().safeParse(id).success) notFound();

  const [user, history, me, viewerRole] = await Promise.all([
    getAdminUser(id),
    listAuditEntries({ targetUserId: id, limit: 50 }),
    getCurrentUser(),
    getViewerRole(),
  ]);
  if (!user) notFound();
  // What this viewer's team role may do (matrix: lib/admin/permissions.ts). The history needs
  // `audit.view` (admin, manager); the edit button `users.manage`. Another team member's profile
  // is the Admin's alone (`team.manage`, 09.12.2026) — the database refuses the rest anyway, so the
  // buttons don't show.
  const othersTeamMember = Boolean(user.staff_role) && me?.id !== user.id;
  const teamGate = !othersTeamMember || staffCan(viewerRole, 'team.manage');
  const can = {
    manage: teamGate && staffCan(viewerRole, 'users.manage'),
    moderate: teamGate && staffCan(viewerRole, 'users.moderate'),
    team: staffCan(viewerRole, 'team.manage'),
  };
  const canSeeHistory = staffCan(viewerRole, 'audit.view');

  const t = await getTranslations('admin.user');
  const tUsers = await getTranslations('admin.users');
  const tAdmin = await getTranslations('admin');
  const tActions = await getTranslations('admin.user.actions');
  const tCatalog = await getTranslations('catalog');
  const industryLabels = getIndustryLabelMap(tCatalog);

  const publicHref =
    user.account_type === 'mindsetter'
      ? user.is_public
        ? `/mindsetters/${user.username}`
        : null
      : `/members/${user.username}`;

  const location = resolveLocationText({ city: user.city, country: user.country });
  const languages = resolveLanguageText({ languages: user.languages });
  const industries = user.industries
    .map((slug) => industryLabels.get(slug))
    .filter((label): label is string => Boolean(label));
  const customIndustry = user.industry_custom
    ? `${user.industry_custom} — ${t(`customIndustryStatus.${(user.industry_custom_status ?? 'pending') as 'pending'}`)}`
    : null;

  const accountFields: Field[] = [
    { label: t('fields.email'), value: user.email },
    { label: t('fields.username'), value: `@${user.username}` },
    { label: t('fields.type'), value: tUsers(`type.${user.account_type as 'member'}`) },
    {
      label: t('fields.verification'),
      value: tUsers(`verification.${user.verification_status as 'unverified'}`),
    },
    {
      label: t('fields.page'),
      // A Member's page exists from sign-up (open to guests since 19.11.2026); a Mindsetter's
      // only once their Mindsetter page does.
      value:
        user.account_type !== 'mindsetter' || user.hasMindsetterPage
          ? tUsers(user.is_public ? 'published.yes' : 'published.no')
          : t('noPage'),
    },
    { label: t('fields.account'), value: tUsers(user.is_blocked ? 'blocked.yes' : 'blocked.no') },
    {
      label: t('fields.staffRole'),
      value:
        user.staff_role === 'admin' ||
        user.staff_role === 'manager' ||
        user.staff_role === 'moderator'
          ? tUsers(`badges.${user.staff_role}`)
          : null,
    },
    { label: t('fields.joined'), value: formatAdminDate(user.created_at, locale) },
    {
      label: t('fields.lastSignIn'),
      value: formatAdminDate(user.last_sign_in_at, locale) ?? tUsers('never'),
    },
    {
      label: t('fields.onboardingStep'),
      value: user.onboarding_step === null ? null : String(user.onboarding_step),
    },
  ];
  const profileFields: Field[] = [
    { label: t('fields.company'), value: user.company },
    { label: t('fields.role'), value: user.role },
    { label: t('fields.location'), value: location },
    { label: t('fields.languages'), value: languages },
    {
      label: t('fields.industries'),
      value: industries.length ? industries.join(', ') : null,
      wide: true,
    },
    { label: t('fields.customIndustry'), value: customIndustry, wide: true },
    { label: t('fields.bio'), value: user.bio, wide: true },
  ];

  const renderFields = (fields: Field[]) => (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
      {fields.map((field) => (
        <div
          key={field.label}
          className={cn('flex min-w-0 flex-col gap-1', field.wide && 'sm:col-span-2')}
        >
          <dt className="text-[11px] font-bold tracking-[0.12em] text-muted-foreground uppercase">
            {field.label}
          </dt>
          <dd
            className={cn(
              'text-sm break-words whitespace-pre-line',
              field.value ? 'text-foreground' : 'text-white/30',
            )}
          >
            {field.value || t('none')}
          </dd>
        </div>
      ))}
    </dl>
  );

  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/admin/users"
        className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-primary"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        {t('back')}
      </Link>

      <header
        className={cn(
          ADMIN_PANEL,
          'relative overflow-hidden p-5 sm:p-6',
          user.is_blocked && 'ring-error/40',
        )}
      >
        <div
          className={cn(
            'pointer-events-none absolute inset-0 opacity-80',
            user.is_blocked
              ? 'bg-[radial-gradient(120%_140%_at_0%_0%,rgba(255,107,107,0.14),transparent_55%)]'
              : 'bg-[radial-gradient(120%_140%_at_0%_0%,rgba(121,185,227,0.16),transparent_55%)]',
          )}
          aria-hidden="true"
        />
        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-4">
            <AccountAvatar
              avatarUrl={user.avatar_url}
              displayName={adminDisplayName(user)}
              className="size-16 shrink-0 ring-2 ring-white/15 sm:size-20"
            />
            <div className="flex min-w-0 flex-col gap-2">
              <h1 className="font-display text-[26px] leading-tight break-words md:text-[32px]">
                {adminDisplayName(user)}
              </h1>
              <p className="truncate text-sm text-muted-foreground">
                @{user.username} · {user.email}
              </p>
              <UserStatusBadges user={user} />
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            {can.manage ? (
              <Link
                href={`/admin/users/${user.id}/edit`}
                className="inline-flex h-10 w-fit items-center gap-2 rounded-lg bg-[image:var(--gradient-primary)] px-4 text-sm font-bold text-black transition-opacity hover:opacity-90"
              >
                <PencilLine className="size-4" aria-hidden="true" />
                {t('editProfile')}
              </Link>
            ) : null}
            {publicHref ? (
              <Link
                href={publicHref}
                target="_blank"
                className="inline-flex h-10 w-fit items-center gap-2 rounded-lg px-4 text-sm font-medium text-foreground ring-1 ring-white/15 transition-colors hover:bg-white/[0.06] hover:ring-white/30"
              >
                {t('openPublic')}
                <ExternalLink className="size-4" aria-hidden="true" />
              </Link>
            ) : null}
          </div>
        </div>
      </header>

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-6">
          <section className={cn(ADMIN_PANEL, 'flex flex-col gap-5 p-5 sm:p-6')}>
            <AdminPanelHeading icon={<UserRound />} title={t('sections.account')} />
            {renderFields(accountFields)}
          </section>
          <section className={cn(ADMIN_PANEL, 'flex flex-col gap-5 p-5 sm:p-6')}>
            <AdminPanelHeading icon={<IdCard />} tone="muted" title={t('sections.profile')} />
            {renderFields(profileFields)}
          </section>
        </div>

        <AdminUserActions
          userId={user.id}
          firstName={user.full_name}
          isSelf={me?.id === user.id}
          isMindsetter={user.account_type === 'mindsetter'}
          hasMindsetterPage={user.hasMindsetterPage}
          verified={user.verification_status === 'verified'}
          published={user.is_public}
          blocked={user.is_blocked}
          teamRole={
            user.staff_role === 'admin' ||
            user.staff_role === 'manager' ||
            user.staff_role === 'moderator'
              ? user.staff_role
              : null
          }
          industryCustom={user.industry_custom}
          industryCustomStatus={user.industry_custom_status}
          catalog={{
            status: user.catalog_status as 'pending' | 'approved' | 'rejected',
            ready: user.catalog_ready,
            reviewedLabel: user.catalogReviewedAt
              ? user.catalogReviewedBy
                ? tActions('catalogReviewed', {
                    date: formatAdminDate(user.catalogReviewedAt, locale) ?? '',
                    name: user.catalogReviewedBy,
                  })
                : tActions('catalogReviewedNoName', {
                    date: formatAdminDate(user.catalogReviewedAt, locale) ?? '',
                  })
              : null,
            note: user.catalogReviewNote,
            resubmittedLabel: user.catalog_resubmitted_at
              ? tActions('catalogResubmitted', {
                  date: formatAdminDate(user.catalog_resubmitted_at, locale) ?? '',
                })
              : null,
          }}
          can={can}
        />
      </div>

      {canSeeHistory ? (
        <section className="flex flex-col gap-4">
          <AdminPanelHeading
            icon={<History />}
            tone="muted"
            title={
              <span className="flex items-center gap-2">
                {t('history')}
                <span className="rounded-full bg-white/[0.08] px-2.5 py-0.5 text-xs font-medium text-foreground">
                  {history.length}
                </span>
              </span>
            }
          />
          <AuditList entries={history} locale={locale} showTarget={false} />
          <p className="text-tiny text-muted-foreground">{tAdmin('timezoneNote')}</p>
        </section>
      ) : null}
    </div>
  );
}
