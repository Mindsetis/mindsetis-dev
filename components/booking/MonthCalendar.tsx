'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

import {
  addDays,
  dateKey,
  formatDayLong,
  formatDayShort,
  formatMonthYear,
  gmtOffsetLabel,
  keyToDate,
} from './time';

type MonthCalendarProps = {
  /** First and last bookable calendar day (viewer's zone). */
  firstDay: string;
  lastDay: string;
  today: string;
  /** Days that have at least one free slot. */
  daysWithSlots: ReadonlySet<string>;
  selected: string | null;
  timeZone: string;
  now: Date;
  onSelect: (key: string) => void;
  onDone: () => void;
};

const CELL = 'flex size-9 items-center justify-center rounded-full text-base';

/**
 * "Open full calendar" (Figma `1778:37124`): a month grid inside the Date section. Days with free
 * slots are bright with a dot, the rest are dimmed and can't be chosen. Keyboard: one tab stop
 * (the roving-focus day), arrows move by day / week, Home/End by the week's ends, Escape = Done.
 */
export function MonthCalendar({
  firstDay,
  lastDay,
  today,
  daysWithSlots,
  selected,
  timeZone,
  now,
  onSelect,
  onDone,
}: MonthCalendarProps) {
  const t = useTranslations('booking.calendar');
  const locale = useLocale();
  const weekStart = locale === 'es' ? 1 : 0; // Monday-first in Spanish, Sunday-first in English
  const [focusKey, setFocusKey] = useState(selected ?? firstDay);
  const shouldFocus = useRef(false);
  const gridRef = useRef<HTMLDivElement>(null);

  const [year, month] = focusKey.split('-').map(Number) as [number, number];
  const firstOfMonth = dateKey(year, month, 1);
  const lastOfMonth = dateKey(year, month + 1, 0);
  const lead = (keyToDate(firstOfMonth).getUTCDay() - weekStart + 7) % 7;
  const cells = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: Number(lastOfMonth.slice(8)) }, (_, i) => dateKey(year, month, i + 1)),
  ];

  const firstMonth = firstDay.slice(0, 7);
  const lastMonth = lastDay.slice(0, 7);
  const canGoBack = firstOfMonth.slice(0, 7) > firstMonth;
  const canGoForward = firstOfMonth.slice(0, 7) < lastMonth;

  useEffect(() => {
    if (!shouldFocus.current) return;
    shouldFocus.current = false;
    gridRef.current?.querySelector<HTMLElement>(`[data-date="${focusKey}"]`)?.focus();
  }, [focusKey]);

  function move(target: string) {
    const clamped = target < firstDay ? firstDay : target > lastDay ? lastDay : target;
    if (clamped === focusKey) return;
    setFocusKey(clamped);
    shouldFocus.current = true;
  }

  function shiftMonth(delta: number) {
    const target = dateKey(year, month + delta, 1);
    const clamped = target < firstDay ? firstDay : target > lastDay ? lastDay : target;
    setFocusKey(clamped);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };
    if (event.key in steps) {
      event.preventDefault();
      move(addDays(focusKey, steps[event.key]!));
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const offset = (keyToDate(focusKey).getUTCDay() - weekStart + 7) % 7;
      move(addDays(focusKey, event.key === 'Home' ? -offset : 6 - offset));
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onDone();
    }
  }

  const weekdayLabels = Array.from({ length: 7 }, (_, i) => {
    // 2023-01-01 was a Sunday: 1 + (weekStart + i) walks the week in display order.
    const key = dateKey(2023, 1, 1 + ((weekStart + i) % 7));
    return new Intl.DateTimeFormat(locale === 'es' ? 'es-ES' : 'en-US', {
      timeZone: 'UTC',
      weekday: 'short',
    })
      .format(keyToDate(key))
      .slice(0, 2);
  });

  return (
    <div
      role="group"
      aria-label={t('label')}
      className="flex flex-col gap-4 rounded-2xl border border-primary/60 bg-card p-4 shadow-glow-primary-outline sm:p-6"
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-label={t('previousMonth')}
          disabled={!canGoBack}
          onClick={() => shiftMonth(-1)}
          className="flex size-9 items-center justify-center rounded-full text-foreground outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:text-border"
        >
          <ChevronLeft className="size-5" aria-hidden="true" />
        </button>
        <p aria-live="polite" className="text-base font-bold capitalize">
          {formatMonthYear(year, month, locale)}
        </p>
        <button
          type="button"
          aria-label={t('nextMonth')}
          disabled={!canGoForward}
          onClick={() => shiftMonth(1)}
          className="flex size-9 items-center justify-center rounded-full text-foreground outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:text-border"
        >
          <ChevronRight className="size-5" aria-hidden="true" />
        </button>
      </div>

      <div ref={gridRef} onKeyDown={onKeyDown} className="grid grid-cols-7 gap-y-2">
        {weekdayLabels.map((label, i) => (
          <span
            key={i}
            aria-hidden="true"
            className="text-center text-[11px] font-bold tracking-[0.2em] text-muted-foreground uppercase"
          >
            {label}
          </span>
        ))}
        {cells.map((key, i) => {
          if (!key) return <span key={`blank-${i}`} />;
          const inWindow = key >= firstDay && key <= lastDay;
          const free = inWindow && daysWithSlots.has(key);
          const isSelected = key === selected;
          return (
            <div key={key} className="flex justify-center">
              <button
                type="button"
                data-date={key}
                tabIndex={key === focusKey ? 0 : -1}
                aria-disabled={!free || undefined}
                aria-pressed={isSelected}
                aria-label={formatDayLong(key, locale)}
                onClick={() => {
                  setFocusKey(key);
                  if (free) onSelect(key);
                }}
                className={cn(
                  CELL,
                  'relative cursor-pointer outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                  free ? 'text-foreground hover:bg-white/10' : 'cursor-not-allowed text-border',
                  key === today && !isSelected && 'border border-muted-foreground',
                  isSelected && 'bg-primary font-bold text-primary-foreground hover:bg-primary',
                )}
              >
                {Number(key.slice(8))}
                {free && !isSelected ? (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0.5 size-1 rounded-full bg-primary"
                  />
                ) : null}
              </button>
            </div>
          );
        })}
      </div>

      <p className="flex items-center gap-2 text-tiny text-muted-foreground">
        <span aria-hidden="true" className="size-1 rounded-full bg-primary" />
        {t('withSlots')}
      </p>

      <div className="flex items-center justify-between gap-3 border-t border-border/40 pt-4">
        <p className="text-tiny text-muted-foreground">
          {selected
            ? t('summary', {
                date: formatDayShort(selected, locale),
                offset: gmtOffsetLabel(timeZone, now),
              })
            : null}
        </p>
        <Button type="button" variant="outline" size="default" onClick={onDone} className="h-12">
          {t('done')}
        </Button>
      </div>
    </div>
  );
}
