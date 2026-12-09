import {
  ArrowLeft,
  CalendarClock,
  Clock,
  ExternalLink,
  Flag,
  MessageSquareText,
  Star,
} from 'lucide-react';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { z } from 'zod';

import { ReviewHideButton } from '@/components/admin/ReviewHideButton';
import {
  Field,
  formatInZone,
  PersonCell,
  RatingStars,
  safeHttpsHref,
  SessionStatusPill,
} from '@/components/admin/session-ui';
import { SessionAdminActions } from '@/components/admin/SessionAdminActions';
import { ADMIN_PANEL, AdminPanelHeading, StatusPill } from '@/components/admin/ui';
import { Link } from '@/i18n/navigation';
import { getViewerRole } from '@/lib/admin/access';
import { formatAdminDate } from '@/lib/admin/format';
import { staffCan } from '@/lib/admin/permissions';
import { getAdminSessionDetail } from '@/lib/admin/sessions-queries';
import { cn } from '@/lib/utils';

type AdminSessionPageProps = { params: Promise<{ locale: string; id: string }> };

type TimelineEvent = { at: string; text: string };

/** One session in the back office: who, when (in every zone), what happened, and the actions. */
export default async function AdminSessionPage({ params }: AdminSessionPageProps) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  if (!z.string().uuid().safeParse(id).success) notFound();

  const detail = await getAdminSessionDetail(id);
  if (!detail) notFound();
  const role = await getViewerRole();
  const { session, mindsetter, booker, proposals, reports, review, names } = detail;

  const t = await getTranslations('admin.session');
  const tSessions = await getTranslations('admin.sessions');
  const tReports = await getTranslations('admin.reports');
  const tAdmin = await getTranslations('admin');

  const nameOf = (userId: string | null) => (userId ? (names[userId] ?? '—') : '—');
  const date = (iso: string | null | undefined) => formatAdminDate(iso, locale);
  const openReports = reports.filter((r) => r.status === 'open').length;
  const meetHref = safeHttpsHref(session.meet_url);

  // Timeline: what the database recorded, oldest first.
  const events: TimelineEvent[] = [];
  const push = (at: string | null | undefined, text: string) => {
    if (at) events.push({ at, text });
  };
  push(session.created_at, t('timeline.requested', { name: nameOf(session.booker_id) }));
  push(
    session.responded_at,
    t(session.status === 'declined' ? 'timeline.declined' : 'timeline.responded', {
      name: nameOf(session.mindsetter_id),
    }),
  );
  for (const p of proposals) {
    push(p.created_at, t('timeline.proposed', { name: nameOf(p.proposed_by) }));
  }
  push(session.mindsetter_confirmed_at, t('timeline.confirmed', { name: mindsetter.name }));
  push(session.booker_confirmed_at, t('timeline.confirmed', { name: booker.name }));
  for (const r of reports) {
    push(r.created_at, t('timeline.reported', { name: nameOf(r.reporter_id) }));
    push(r.resolved_at, t('timeline.resolved', { name: nameOf(r.resolved_by) }));
  }
  if (review) push(review.created_at, t('timeline.reviewed', { name: nameOf(review.author_id) }));
  push(
    session.cancelled_at,
    t('timeline.cancelled', {
      name: session.cancelled_by ? nameOf(session.cancelled_by) : '—',
      reason: session.cancel_reason ?? '—',
    }),
  );
  events.sort((a, b) => a.at.localeCompare(b.at));

  const when = (zone: string) => formatInZone(session.starts_at, zone, locale) ?? '—';

  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/admin/sessions"
        className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-primary"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        {t('back')}
      </Link>

      <header className={cn(ADMIN_PANEL, 'flex flex-col gap-3 p-5 sm:p-6')}>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-display text-[26px] leading-tight md:text-[30px]">
            {session.topic || t('noTopic')}
          </h1>
          <SessionStatusPill status={session.status} />
          {openReports > 0 ? (
            <StatusPill tone="danger">
              <Flag className="size-3" aria-hidden="true" />
              {tSessions('flags.openReports', { count: openReports })}
            </StatusPill>
          ) : null}
        </div>
        <p className="text-sm text-muted-foreground">
          {date(session.starts_at)} · {tSessions('minutes', { count: session.duration_min ?? 0 })} ·{' '}
          <span className="font-mono text-xs">{session.id}</span>
        </p>
      </header>

      <SessionAdminActions
        sessionId={session.id}
        status={session.status}
        openReports={openReports}
        canCancel={staffCan(role, 'sessions.manage')}
        canResolve={staffCan(role, 'reports.resolve')}
      />

      <section className={cn(ADMIN_PANEL, 'flex flex-col gap-5 p-5 sm:p-6')}>
        <AdminPanelHeading icon={<CalendarClock />} title={t('sections.people')} />
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          {(
            [
              ['mindsetter', mindsetter],
              ['booker', booker],
            ] as const
          ).map(([role, person]) => (
            <div key={role} className="flex flex-col gap-3">
              <p className="text-[11px] font-bold tracking-[0.12em] text-muted-foreground uppercase">
                {t(`roles.${role}`)}
              </p>
              <PersonCell
                id={person.id || null}
                name={person.name}
                username={person.username}
                email={person.email}
              />
              <dl className="grid grid-cols-1 gap-3">
                <Field label={t('fields.zone')}>{person.timeZone}</Field>
                <Field label={t('fields.localTime')}>{when(person.timeZone)}</Field>
              </dl>
            </div>
          ))}
        </div>
      </section>

      <section className={cn(ADMIN_PANEL, 'flex flex-col gap-5 p-5 sm:p-6')}>
        <AdminPanelHeading icon={<Clock />} title={t('sections.details')} />
        <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
          <Field label={t('fields.startsUtc')}>{date(session.starts_at) ?? '—'}</Field>
          <Field label={t('fields.endsUtc')}>{date(session.ends_at) ?? '—'}</Field>
          <Field label={t('fields.duration')}>
            {tSessions('minutes', { count: session.duration_min ?? 0 })}
          </Field>
          <Field label={t('fields.type')}>{session.session_type}</Field>
          <Field label={t('fields.reschedules')}>{session.reschedule_count}</Field>
          <Field label={t('fields.expires')}>
            {session.status === 'requested' ? (date(session.expires_at) ?? '—') : '—'}
          </Field>
          <Field label={t('fields.confirmedMindsetter')}>
            {date(session.mindsetter_confirmed_at) ?? t('notYet')}
          </Field>
          <Field label={t('fields.confirmedBooker')}>
            {date(session.booker_confirmed_at) ?? t('notYet')}
          </Field>
          <Field label={t('fields.meeting')} wide>
            {meetHref ? (
              <a
                href={meetHref}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="inline-flex items-center gap-1 break-all text-primary hover:underline"
              >
                {meetHref}
                <ExternalLink className="size-3.5 shrink-0" aria-hidden="true" />
              </a>
            ) : (
              <span className="text-white/30">—</span>
            )}
          </Field>
          {session.status === 'cancelled' ? (
            <Field label={t('fields.cancelReason')} wide>
              {session.cancel_reason ?? '—'}
              {session.cancelled_by ? ` (${nameOf(session.cancelled_by)})` : ''}
            </Field>
          ) : null}
        </dl>
      </section>

      <section className={cn(ADMIN_PANEL, 'flex flex-col gap-4 p-5 sm:p-6')}>
        <AdminPanelHeading icon={<MessageSquareText />} title={t('sections.message')} />
        <p
          className={cn(
            'rounded-xl bg-white/[0.03] p-4 text-sm break-words whitespace-pre-line',
            !session.request_message && 'text-white/30',
          )}
        >
          {session.request_message || t('none')}
        </p>
      </section>

      <section className={cn(ADMIN_PANEL, 'flex flex-col gap-4 p-5 sm:p-6')}>
        <AdminPanelHeading icon={<Clock />} title={t('sections.timeline')} />
        <ol className="flex flex-col gap-3">
          {events.map((event, index) => (
            <li
              key={`${event.at}-${index}`}
              className="flex flex-col gap-0.5 text-sm sm:flex-row sm:gap-4"
            >
              <span className="w-44 shrink-0 text-muted-foreground">{date(event.at)}</span>
              <span className="break-words">{event.text}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className={cn(ADMIN_PANEL, 'flex flex-col gap-4 p-5 sm:p-6')}>
        <AdminPanelHeading
          icon={<CalendarClock />}
          title={t('sections.proposals')}
          hint={proposals.length === 0 ? t('none') : undefined}
        />
        {proposals.length > 0 ? (
          <ul className="flex flex-col divide-y divide-white/[0.06]">
            {proposals.map((p) => (
              <li key={p.id} className="flex flex-col gap-1 py-3 text-sm first:pt-0 last:pb-0">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-bold">{nameOf(p.proposed_by)}</span>
                  <StatusPill
                    tone={
                      p.status === 'accepted'
                        ? 'success'
                        : p.status === 'pending'
                          ? 'warning'
                          : 'muted'
                    }
                  >
                    {t(`proposalStatus.${p.status as 'pending'}`)}
                  </StatusPill>
                </span>
                <span className="text-muted-foreground">
                  {t('proposedFor', {
                    start: date(p.starts_at) ?? '—',
                    end: date(p.ends_at) ?? '—',
                  })}
                </span>
                <span className="text-xs text-muted-foreground">
                  {t('proposedAt', { at: date(p.created_at) ?? '—' })}
                  {p.responded_at
                    ? ` · ${t('respondedAt', { at: date(p.responded_at) ?? '—' })}`
                    : ''}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className={cn(ADMIN_PANEL, 'flex flex-col gap-4 p-5 sm:p-6')}>
        <AdminPanelHeading
          icon={<Flag />}
          tone={openReports > 0 ? 'danger' : 'info'}
          title={t('sections.reports')}
          hint={reports.length === 0 ? t('none') : undefined}
        />
        {reports.length > 0 ? (
          <ul className="flex flex-col gap-4">
            {reports.map((r) => (
              <li key={r.id} className="flex flex-col gap-2 rounded-xl bg-white/[0.03] p-4 text-sm">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-bold">{nameOf(r.reporter_id)}</span>
                  <StatusPill tone={r.status === 'open' ? 'danger' : 'success'}>
                    {tReports(`status.${r.status as 'open'}`)}
                  </StatusPill>
                  <span className="text-xs text-muted-foreground">{date(r.created_at)}</span>
                </span>
                <span className="font-medium">{tReports(`reason.${r.reason as 'other'}`)}</span>
                {r.details ? (
                  <span className="break-words whitespace-pre-line text-foreground/90">
                    {r.details}
                  </span>
                ) : null}
                {r.status === 'resolved' ? (
                  <span className="text-muted-foreground">
                    {t('resolvedLine', {
                      outcome: r.outcome ? tReports(`outcome.${r.outcome as 'took_place'}`) : '—',
                      name: nameOf(r.resolved_by),
                      at: date(r.resolved_at) ?? '—',
                    })}
                    {r.resolution_note ? ` — ${r.resolution_note}` : ''}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className={cn(ADMIN_PANEL, 'flex flex-col gap-4 p-5 sm:p-6')}>
        <AdminPanelHeading
          icon={<Star />}
          title={t('sections.review')}
          hint={!review ? t('none') : undefined}
          aside={
            review ? <ReviewHideButton reviewId={review.id} hidden={review.is_hidden} /> : null
          }
        />
        {review ? (
          <div className="flex flex-col gap-2 text-sm">
            <span className="flex flex-wrap items-center gap-3">
              <RatingStars rating={review.rating} />
              <StatusPill tone={review.is_hidden ? 'danger' : 'success'}>
                {t(review.is_hidden ? 'reviewHidden' : 'reviewVisible')}
              </StatusPill>
              <span className="text-xs text-muted-foreground">
                {nameOf(review.author_id)} · {date(review.created_at)}
              </span>
            </span>
            {review.body ? (
              <p className="rounded-xl bg-white/[0.03] p-4 break-words whitespace-pre-line">
                {review.body}
              </p>
            ) : null}
            {review.is_hidden ? (
              <p className="text-muted-foreground">
                {t('hiddenLine', {
                  name: nameOf(review.hidden_by),
                  at: date(review.hidden_at) ?? '—',
                })}
                {review.hidden_reason ? ` — ${review.hidden_reason}` : ''}
              </p>
            ) : null}
          </div>
        ) : null}
      </section>

      <p className="text-tiny text-muted-foreground">{tAdmin('timezoneNote')}</p>
    </div>
  );
}
