'use client';

import { Star } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';

import { cn } from '@/lib/utils';

const STARS = [1, 2, 3, 4, 5] as const;

type StarInputProps = {
  value: number;
  onChange: (value: number) => void;
  /** Id of the element that names the group (the "Your rating" label). */
  labelledBy: string;
  invalid?: boolean;
  describedBy?: string;
};

/**
 * 1–5 stars as a native radio group (Figma `773:10434`): arrow keys move and select, Tab enters
 * and leaves the group, each star announces "N stars". Hovering previews the fill.
 */
export function StarInput({ value, onChange, labelledBy, invalid, describedBy }: StarInputProps) {
  const t = useTranslations('bookings.review');
  const name = useId();
  const [hover, setHover] = useState(0);
  const shown = hover || value;

  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      aria-invalid={invalid || undefined}
      aria-required="true"
      className="flex gap-1"
      onMouseLeave={() => setHover(0)}
    >
      {STARS.map((star) => (
        <label
          key={star}
          className="relative flex size-10 cursor-pointer items-center justify-center"
          onMouseEnter={() => setHover(star)}
        >
          <input
            type="radio"
            name={name}
            value={star}
            checked={value === star}
            onChange={() => onChange(star)}
            aria-label={t('starsLabel', { count: star })}
            className="peer sr-only"
          />
          <Star
            aria-hidden="true"
            className={cn(
              'size-7 transition-colors peer-focus-visible:rounded-sm peer-focus-visible:ring-2 peer-focus-visible:ring-ring',
              star <= shown ? 'fill-[#f5c64d] text-[#f5c64d]' : 'text-muted-foreground',
            )}
          />
        </label>
      ))}
    </div>
  );
}

/** Read-only stars ("Your review ★★★★☆"). */
export function StarsDisplay({ rating, className }: { rating: number; className?: string }) {
  const t = useTranslations('bookings.review');
  return (
    <span
      role="img"
      aria-label={t('ratingOutOf', { rating })}
      className={cn('inline-flex gap-0.5', className)}
    >
      {STARS.map((star) => (
        <Star
          key={star}
          aria-hidden="true"
          className={cn(
            'size-4',
            star <= rating ? 'fill-[#f5c64d] text-[#f5c64d]' : 'text-muted-foreground',
          )}
        />
      ))}
    </span>
  );
}
