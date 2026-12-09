import { Star } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { type PillTone, StatusPill } from '@/components/admin/ui';
import { Link } from '@/i18n/navigation';
import { safeMeetingHref } from '@/lib/sessions/rules';
import { cn } from '@/lib/utils';
import type { SessionStatus } from '@/lib/validation/admin-sessions';

/** Shared bits of the Sessions / Reports / Reviews admin screens. */

const STATUS_TONE: Record<SessionStatus, PillTone> = {
  requested: 'warning',
  scheduled: 'info',
  completed: 'success',
  disputed: 'danger',
  cancelled: 'muted',
  declined: 'muted',
  expired: 'muted',
};

/** The paid-flow statuses (`completed_pending`, `held`, ...) fall back to a neutral pill. */
export async function SessionStatusPill({ status }: { status: string }) {
  const t = await getTranslations('admin.sessions');
  const known = status in STATUS_TONE;
  return (
    <StatusPill tone={known ? STATUS_TONE[status as SessionStatus] : 'muted'}>
      {known ? t(`status.${status as SessionStatus}`) : status.replace(/_/g, ' ')}
    </StatusPill>
  );
}

/** A moment in a given IANA zone, e.g. "1 Dec 2026, 18:00 (Europe/Kyiv)". */
export function formatInZone(iso: string | null | undefined, timeZone: string, locale: string) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const label = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone,
  }).format(date);
  return timeZone === 'UTC' ? label : `${label} (${timeZone.replace(/_/g, ' ')})`;
}

export function RatingStars({ rating, className }: { rating: number; className?: string }) {
  return (
    <span
      className={cn('inline-flex items-center gap-0.5 text-[#f5b74f]', className)}
      role="img"
      aria-label={`${rating} / 5`}
    >
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          aria-hidden="true"
          className={cn('size-3.5', n <= rating ? 'fill-current' : 'text-white/20')}
        />
      ))}
    </span>
  );
}

/** Person cell: name (links to the admin user card), @username and e-mail underneath. */
export function PersonCell({
  id,
  name,
  username,
  email,
}: {
  id: string | null;
  name: string | null;
  username?: string | null;
  email?: string | null;
}) {
  const label = name || (username ? `@${username}` : '—');
  return (
    <span className="flex max-w-[240px] min-w-0 flex-col gap-0.5">
      {id ? (
        <Link
          href={`/admin/users/${id}`}
          className="truncate font-bold text-foreground transition-colors hover:text-primary"
        >
          {label}
        </Link>
      ) : (
        <span className="truncate font-bold">{label}</span>
      )}
      <span className="truncate text-xs text-muted-foreground">
        {[username ? `@${username}` : null, email].filter(Boolean).join(' · ')}
      </span>
    </span>
  );
}

/** Label + value pair used in detail panels. */
export function Field({
  label,
  children,
  wide,
}: {
  label: string;
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1', wide && 'sm:col-span-2')}>
      <dt className="text-[11px] font-bold tracking-[0.12em] text-muted-foreground uppercase">
        {label}
      </dt>
      <dd className="text-sm break-words whitespace-pre-line text-foreground">{children}</dd>
    </div>
  );
}

/** Only an https link on an allowed meeting service is rendered as a link (it comes from a user). */
export function safeHttpsHref(value: string | null | undefined): string | null {
  return safeMeetingHref(value);
}
