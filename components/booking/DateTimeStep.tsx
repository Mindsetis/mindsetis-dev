'use client';

import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { type Ref, useEffect, useRef, useState } from 'react';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { type DayPart, dayPart, type Slot } from '@/lib/sessions/slots';
import { cn } from '@/lib/utils';
import type { SessionDuration } from '@/lib/validation/mindsetter';

import { MonthCalendar } from './MonthCalendar';
import {
  formatClock,
  formatDayLong,
  formatDayShort,
  formatWeekdayShort,
  gmtOffsetLabel,
  zoneCity,
} from './time';
import type { BookingMindsetter } from './types';
import { WhoCard } from './WhoCard';

export const EYEBROW =
  'text-tiny font-bold tracking-[0.3em] text-muted-foreground uppercase md:text-tiny';

const PARTS: DayPart[] = ['morning', 'afternoon', 'evening'];

type DateTimeStepProps = {
  mindsetter: BookingMindsetter;
  zone: string;
  zoneOptions: { value: string; label: string }[];
  onZone: (zone: string) => void;
  now: Date;
  duration: SessionDuration;
  onDuration: (minutes: SessionDuration) => void;
  /** Consecutive bookable calendar days (viewer's zone). */
  days: string[];
  today: string;
  /** Free slots / every slot on the Mindsetter's schedule, by viewer-zone calendar day. */
  freeByDay: ReadonlyMap<string, Slot[]>;
  allByDay: ReadonlyMap<string, Slot[]>;
  selectedDate: string | null;
  onDate: (key: string) => void;
  selectedSlot: string | null;
  onSlot: (iso: string) => void;
  onContinue: () => void;
  bookingWindowDays: number;
  /** Localized notice from a failed send (e.g. the time was just taken), or null. */
  notice: string | null;
  headingRef: Ref<HTMLHeadingElement>;
};

/** Step 2 — "Choose date and time" (Figma `1775:35379`, `1778:37124`, `1775:37229`; mobile `1786:37764`). */
export function DateTimeStep({
  mindsetter,
  zone,
  zoneOptions,
  onZone,
  now,
  duration,
  onDuration,
  days,
  today,
  freeByDay,
  allByDay,
  selectedDate,
  onDate,
  selectedSlot,
  onSlot,
  onContinue,
  bookingWindowDays,
  notice,
  headingRef,
}: DateTimeStepProps) {
  const t = useTranslations('booking.step1');
  const locale = useLocale();
  const [calendarOpen, setCalendarOpen] = useState(false);
  const calendarToggleRef = useRef<HTMLButtonElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);

  const hasAnySlot = freeByDay.size > 0;
  const daysWithSlots = new Set(freeByDay.keys());

  // Keep the chosen day in view inside the strip (scrolls the strip only, never the page).
  useEffect(() => {
    const strip = stripRef.current;
    const button = strip?.querySelector<HTMLElement>(`[data-date="${selectedDate}"]`);
    if (!strip || !button) return;
    strip.scrollTo({
      left: button.offsetLeft - strip.clientWidth / 2 + button.clientWidth / 2,
      behavior: 'smooth',
    });
  }, [selectedDate]);

  function scrollStrip(direction: 1 | -1) {
    const strip = stripRef.current;
    strip?.scrollBy({ left: direction * strip.clientWidth * 0.8, behavior: 'smooth' });
  }

  const freeToday = selectedDate ? (freeByDay.get(selectedDate) ?? []) : [];
  const freeMs = new Set(freeToday.map((slot) => slot.startsAt.getTime()));
  const allToday = selectedDate ? (allByDay.get(selectedDate) ?? []) : [];

  return (
    <div className="flex flex-col gap-6">
      <h1
        ref={headingRef}
        tabIndex={-1}
        className="font-display text-[32px] leading-none outline-none md:text-h3"
      >
        {t('title')}
      </h1>

      <div className="flex flex-col gap-6 md:rounded-3xl md:border md:border-border md:bg-card md:p-12">
        {notice ? (
          <Alert variant="destructive">
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
        ) : null}

        <WhoCard mindsetter={mindsetter} />

        <section className="flex flex-col gap-2" aria-labelledby="booking-duration">
          <p id="booking-duration" className={EYEBROW}>
            {t('duration')}
          </p>
          <div role="group" aria-labelledby="booking-duration" className="flex flex-wrap gap-2">
            {mindsetter.durations.map((minutes) => (
              <button
                key={minutes}
                type="button"
                aria-pressed={minutes === duration}
                onClick={() => onDuration(minutes)}
                className={cn(
                  'h-14 min-w-[72px] cursor-pointer rounded-lg border px-4 text-base font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                  minutes === duration
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border text-foreground hover:border-foreground',
                )}
              >
                {t('minutes', { count: minutes })}
              </button>
            ))}
          </div>
        </section>

        <section className="flex flex-col gap-2">
          <label htmlFor="booking-zone" className={EYEBROW}>
            {t('timeZone')}
          </label>
          <div className="relative">
            <select
              id="booking-zone"
              value={zone}
              onChange={(event) => onZone(event.target.value)}
              className="h-14 w-full cursor-pointer appearance-none rounded-lg border border-input bg-transparent py-4 pr-11 pl-4 text-base font-medium text-foreground outline-none transition-colors focus-visible:border-input-focus"
            >
              {zoneOptions.map((option) => (
                <option key={option.value} value={option.value} className="bg-popover">
                  {option.label}
                </option>
              ))}
            </select>
            <ChevronDown
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 right-4 size-4 -translate-y-1/2 text-muted-foreground"
            />
          </div>
          <p className="text-tiny text-muted-foreground">
            {t('timeZoneHint', {
              name: mindsetter.name.split(' ')[0] ?? mindsetter.name,
              city: zoneCity(mindsetter.timeZone),
              offset: gmtOffsetLabel(mindsetter.timeZone, now),
            })}
          </p>
        </section>

        {hasAnySlot ? (
          <>
            <section className="flex flex-col gap-3" aria-labelledby="booking-date">
              <div className="flex items-center justify-between gap-3">
                <p id="booking-date" className={EYEBROW}>
                  {t('date')}
                </p>
                <button
                  ref={calendarToggleRef}
                  type="button"
                  aria-expanded={calendarOpen}
                  onClick={() => setCalendarOpen((open) => !open)}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-sm text-tiny text-primary outline-none hover:text-primary-hover focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <CalendarDays className="size-4" aria-hidden="true" />
                  {calendarOpen ? t('closeCalendar') : t('openCalendar')}
                </button>
              </div>

              {calendarOpen ? (
                <MonthCalendar
                  firstDay={days[0]!}
                  lastDay={days[days.length - 1]!}
                  today={today}
                  daysWithSlots={daysWithSlots}
                  selected={selectedDate}
                  timeZone={zone}
                  now={now}
                  onSelect={onDate}
                  onDone={() => {
                    setCalendarOpen(false);
                    calendarToggleRef.current?.focus();
                  }}
                />
              ) : (
                <>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-label={t('previousDays')}
                      onClick={() => scrollStrip(-1)}
                      className="hidden size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring sm:flex"
                    >
                      <ChevronLeft className="size-5" aria-hidden="true" />
                    </button>
                    <div
                      ref={stripRef}
                      className="relative flex min-w-0 flex-1 gap-2 overflow-x-auto py-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                    >
                      {days.map((key) => {
                        const free = daysWithSlots.has(key);
                        const isSelected = key === selectedDate;
                        return (
                          <button
                            key={key}
                            type="button"
                            data-date={key}
                            disabled={!free}
                            aria-pressed={isSelected}
                            aria-label={formatDayLong(key, locale)}
                            onClick={() => onDate(key)}
                            className="group flex w-14 shrink-0 cursor-pointer flex-col items-center gap-1.5 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed"
                          >
                            <span
                              aria-hidden="true"
                              className={cn(
                                'text-[11px] font-bold tracking-[0.2em] uppercase',
                                free ? 'text-foreground' : 'text-border',
                              )}
                            >
                              {formatWeekdayShort(key, locale)}
                            </span>
                            <span
                              aria-hidden="true"
                              className={cn(
                                'flex size-[50px] items-center justify-center rounded-full border text-base transition-colors',
                                isSelected
                                  ? 'border-primary bg-primary font-bold text-primary-foreground'
                                  : free
                                    ? 'border-foreground text-foreground group-hover:border-primary'
                                    : 'border-border/40 text-border',
                              )}
                            >
                              {Number(key.slice(8))}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      aria-label={t('nextDays')}
                      onClick={() => scrollStrip(1)}
                      className="hidden size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring sm:flex"
                    >
                      <ChevronRight className="size-5" aria-hidden="true" />
                    </button>
                  </div>
                  <p className="text-tiny text-muted-foreground">{t('dimmedHint')}</p>
                </>
              )}
            </section>

            {selectedDate ? (
              <section className="flex flex-col gap-3" aria-labelledby="booking-times">
                <p id="booking-times" className={EYEBROW}>
                  {t('availableTimes', { date: formatDayShort(selectedDate, locale) })}
                </p>
                <div className="flex max-h-[300px] flex-col gap-4 overflow-y-auto pr-2">
                  {PARTS.map((part) => {
                    const slots = allToday.filter((slot) => dayPart(slot.startsAt, zone) === part);
                    const hasFree = slots.some((slot) => freeMs.has(slot.startsAt.getTime()));
                    return (
                      <div
                        key={part}
                        role="group"
                        aria-label={t(part)}
                        className="flex flex-col gap-2"
                      >
                        <p className="text-tiny text-muted-foreground">{t(part)}</p>
                        {hasFree ? (
                          <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                            {slots.map((slot) => {
                              const iso = slot.startsAt.toISOString();
                              const free = freeMs.has(slot.startsAt.getTime());
                              return (
                                <button
                                  key={iso}
                                  type="button"
                                  disabled={!free}
                                  aria-pressed={iso === selectedSlot}
                                  onClick={() => onSlot(iso)}
                                  className={cn(
                                    'h-[52px] cursor-pointer rounded-lg border text-base font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:border-border/30 disabled:text-border',
                                    iso === selectedSlot
                                      ? 'border-primary bg-primary text-primary-foreground'
                                      : 'border-border text-foreground hover:border-foreground',
                                  )}
                                >
                                  {formatClock(slot.startsAt, zone)}
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="text-tiny text-muted-foreground">
                            {t(
                              part === 'morning'
                                ? 'noSlotsMorning'
                                : part === 'afternoon'
                                  ? 'noSlotsAfternoon'
                                  : 'noSlotsEvening',
                            )}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            ) : null}
          </>
        ) : (
          <p
            role="status"
            className="rounded-lg bg-white/[0.06] p-4 text-tiny text-muted-foreground"
          >
            {t('noSlotsAtAll', { days: bookingWindowDays })}
          </p>
        )}

        <Button
          type="button"
          variant="primaryOutline"
          size="lg"
          className="w-full"
          disabled={!selectedSlot}
          onClick={onContinue}
        >
          {t('continue')}
        </Button>
      </div>
    </div>
  );
}
