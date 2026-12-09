'use client';

import { useLocale, useTranslations } from 'next-intl';

import {
  formatClock,
  formatShortDay,
  useNow,
  useViewerTimeZone,
} from '@/components/bookings/booking-time';
import { calendarDaysAgo } from '@/components/notifications/notification-format';
import {
  NOTIFICATION_TYPES,
  type NotificationItem,
  type NotificationType,
} from '@/lib/notifications/types';
import { cn } from '@/lib/utils';

/** Colour of the small uppercase type label (Figma: amber request, blue info, green good news). */
const TONE_CLASS = {
  request: 'text-[#f5c64d]',
  info: 'text-primary',
  good: 'text-success',
  bad: 'text-error',
  muted: 'text-muted-foreground',
} as const;
type Tone = keyof typeof TONE_CLASS;

const TONE: Record<NotificationType, Tone> = {
  session_request: 'request',
  session_accepted: 'good',
  session_declined: 'bad',
  session_cancelled: 'bad',
  session_expired: 'muted',
  session_starts_soon: 'info',
  time_proposed: 'request',
  time_accepted: 'good',
  time_declined: 'bad',
  time_expired: 'muted',
  session_follow_up: 'info',
  review_received: 'info',
  report_received: 'request',
  report_resolved: 'info',
  profile_verified: 'good',
  profile_approved: 'good',
  profile_rejected: 'bad',
};

const REPORT_REASONS = ['did_not_take_place', 'no_show', 'technical', 'other'] as const;
type ReportReason = (typeof REPORT_REASONS)[number];

export type NotificationParts = {
  label: string;
  tone: Tone;
  /** "2 min ago" / "yesterday" / "12 Aug". */
  time: string;
  text: string;
  detail: string | null;
};

function isKnownType(type: string): type is NotificationType {
  return (NOTIFICATION_TYPES as readonly string[]).includes(type);
}

/** "2 min ago", "3 hr. ago", "yesterday"; a short date past a week. `now = 0` (SSR) → date only. */
function agoText(
  iso: string,
  now: number,
  locale: string,
  timeZone: string,
  justNow: string,
): string {
  const created = Date.parse(iso);
  if (!now) return formatShortDay(iso, locale, timeZone);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' });
  const minutes = Math.floor((now - created) / 60_000);
  if (minutes < 1) return justNow;
  if (minutes < 60) return rtf.format(-minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return rtf.format(-hours, 'hour');
  const days = calendarDaysAgo(created, now, timeZone);
  if (days < 7) return rtf.format(-days, 'day');
  return formatShortDay(iso, locale, timeZone);
}

/**
 * Builds the label, sentence and detail line of one notification from its `type` + `payload`, in
 * the viewer's language and time zone. `null` for a type this build does not know (skip it).
 */
export function useNotificationParts(
  item: Pick<NotificationItem, 'type' | 'payload' | 'createdAt'>,
): NotificationParts | null {
  const t = useTranslations('notifications');
  const locale = useLocale();
  const timeZone = useViewerTimeZone();
  const now = useNow();

  if (!isKnownType(item.type)) return null;
  const { type, payload } = item;
  const key = `types.${type}` as const;

  const name = payload.other?.name?.trim() || t('someone');
  const topic = payload.topic?.trim();
  const minutesText = payload.durationMin
    ? t('detail.minutes', { count: payload.durationMin })
    : null;

  /** "today at 17:00" / "tomorrow at 09:00" / "12 Aug at 14:00", in the viewer's zone. */
  const when = (iso: string | undefined): string | null => {
    if (!iso) return null;
    const daysAgo = now ? calendarDaysAgo(Date.parse(iso), now, timeZone) : null;
    const day =
      daysAgo === 0
        ? t('detail.today')
        : daysAgo === -1
          ? t('detail.tomorrow')
          : formatShortDay(iso, locale, timeZone);
    return t('detail.at', { day, time: formatClock(iso, locale, timeZone) });
  };

  const join = (...bits: (string | null | undefined | false)[]) => {
    const list = bits.filter((bit): bit is string => Boolean(bit));
    return list.length ? list.join(' · ') : null;
  };

  const sessionDetail = join(topic, minutesText, when(payload.startsAt));

  let text: string;
  let detail: string | null = null;

  switch (type) {
    case 'session_request':
    case 'session_accepted':
    case 'session_declined':
      text = t(`${key}.text`, { name });
      detail = sessionDetail;
      break;
    case 'report_resolved':
      text = t(`${key}.text`, { outcome: payload.outcome ?? 'unknown' });
      detail = sessionDetail;
      break;
    case 'session_cancelled':
      text = t(`${key}.text`, { name, by: payload.byMindsetis ? 'team' : 'person' });
      detail = sessionDetail;
      break;
    case 'session_expired':
      text = t(`${key}.text`, { name, as: payload.asMindsetter ? 'mindsetter' : 'booker' });
      detail = sessionDetail;
      break;
    case 'session_starts_soon': {
      detail = sessionDetail;
      const start = payload.startsAt ? Date.parse(payload.startsAt) : null;
      if (!now || start === null) {
        text = t(`${key}.textUnknown`, { name });
      } else if (start <= now) {
        text = t(`${key}.textStarted`, { name });
      } else {
        const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' });
        const minutes = Math.max(1, Math.round((start - now) / 60_000));
        const rel =
          minutes < 60
            ? rtf.format(minutes, 'minute')
            : minutes < 48 * 60
              ? rtf.format(Math.round(minutes / 60), 'hour')
              : rtf.format(Math.round(minutes / 1440), 'day');
        text = t(`${key}.text`, { name, when: rel });
      }
      break;
    }
    case 'time_proposed':
    case 'time_accepted':
    case 'time_declined':
    case 'time_expired':
      text = t(`${key}.text`, { name });
      detail = join(topic, when(payload.proposedStartsAt ?? payload.startsAt));
      break;
    case 'session_follow_up':
      text = t(`${key}.text`, { name });
      detail = t(`${key}.detail`);
      break;
    case 'review_received':
      text = t(`${key}.text`, { name });
      detail = join(payload.rating ? t('detail.rating', { rating: payload.rating }) : null, topic);
      break;
    case 'report_received': {
      text = t(`${key}.text`, { name: payload.reporterName?.trim() || t('someone') });
      const reason = (REPORT_REASONS as readonly string[]).includes(payload.reason ?? '')
        ? t(`reasons.${payload.reason as ReportReason}`)
        : null;
      detail = join(reason, when(payload.startsAt));
      break;
    }
    case 'profile_verified':
    case 'profile_approved':
      text = t(`${key}.text`);
      break;
    case 'profile_rejected':
      text = t(`${key}.text`);
      detail = payload.note?.trim() ? t('detail.teamNote', { note: payload.note.trim() }) : null;
      break;
  }

  return {
    label: t(`${key}.label`),
    tone: TONE[type],
    time: agoText(item.createdAt, now, locale, timeZone, t('relative.justNow')),
    text,
    detail,
  };
}

type NotificationTextProps = {
  parts: NotificationParts;
  /** The sentence is the link of a row; it is rendered by the caller around this block. */
  className?: string;
};

/**
 * The text block of a notification (Figma `1089:10418`): coloured uppercase type label + relative
 * time, the sentence, and a muted detail line. Shared by the bell's dropdown and the page.
 */
export function NotificationText({ parts, className }: NotificationTextProps) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-0.5', className)}>
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span
          className={cn('text-[11px] font-bold tracking-[0.3em] uppercase', TONE_CLASS[parts.tone])}
        >
          {parts.label}
        </span>
        <span className="text-tiny text-muted-foreground">· {parts.time}</span>
      </p>
      <p className="text-base break-words text-foreground">{parts.text}</p>
      {parts.detail ? (
        <p className="text-tiny break-words text-muted-foreground">{parts.detail}</p>
      ) : null}
    </div>
  );
}
