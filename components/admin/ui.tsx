import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * Admin panel building blocks (14.11.2026 styling pass). There is no Figma for the back office,
 * so these stay on the site tokens but give the panel its own hierarchy: soft hairlines instead
 * of the bright #747474 form border, tinted status pills, icon chips and one accent per meaning —
 * blue (primary) = information, teal (success) = good / verified, red (error) = blocked / risky,
 * amber = waiting for a decision.
 */

export const ADMIN_PANEL = 'rounded-2xl bg-[#121212] ring-1 ring-white/[0.07]';

export const ADMIN_TABLE_WRAP = cn(ADMIN_PANEL, 'overflow-x-auto');
export const ADMIN_THEAD =
  'bg-white/[0.04] text-[11px] font-bold tracking-[0.12em] text-muted-foreground uppercase';
export const ADMIN_TH = 'px-4 py-3 text-left font-bold';
export const ADMIN_TR =
  'border-t border-white/[0.06] align-top transition-colors odd:bg-white/[0.015] hover:bg-primary/[0.06]';
export const ADMIN_TD = 'px-4 py-3.5';

export const ADMIN_FIELD =
  'h-11 w-full rounded-lg border border-white/15 bg-black px-3 text-sm font-normal tracking-normal normal-case text-foreground outline-none transition-colors hover:border-white/30 focus-visible:border-primary';

export function AdminPageHeader({
  title,
  description,
  icon,
  actions,
}: {
  title: string;
  description?: string;
  icon?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-4 border-b border-white/[0.07] pb-6 sm:flex-row sm:items-end sm:justify-between">
      <div className="flex items-center gap-4">
        {icon ? (
          <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-[image:var(--gradient-primary)] text-black shadow-glow-primary [&_svg]:size-6">
            {icon}
          </span>
        ) : null}
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-[28px] leading-tight md:text-[34px]">{title}</h1>
          {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        </div>
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </header>
  );
}

export function AdminSectionTitle({ children, count }: { children: ReactNode; count?: number }) {
  return (
    <h2 className="flex items-center gap-2 text-[11px] font-bold tracking-[0.18em] text-muted-foreground uppercase">
      {children}
      {count !== undefined ? (
        <span className="rounded-full bg-white/[0.08] px-2 py-0.5 text-[11px] tracking-normal text-foreground">
          {count}
        </span>
      ) : null}
    </h2>
  );
}

/** Heading row inside a panel: small icon chip, title, optional hint and right-side slot. */
export function AdminPanelHeading({
  icon,
  tone = 'info',
  title,
  hint,
  aside,
}: {
  icon: ReactNode;
  tone?: PillTone;
  title: ReactNode;
  hint?: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex items-start gap-3">
        <IconChip tone={tone} className="size-9 rounded-lg [&_svg]:size-[18px]">
          {icon}
        </IconChip>
        <div className="flex min-w-0 flex-col gap-0.5 pt-0.5">
          <h2 className="text-base font-bold text-foreground">{title}</h2>
          {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
        </div>
      </div>
      {aside ? <div className="flex shrink-0 flex-wrap items-center gap-2">{aside}</div> : null}
    </div>
  );
}

export type PillTone = 'success' | 'info' | 'muted' | 'danger' | 'warning' | 'accent';

const PILL_TONES: Record<PillTone, string> = {
  success: 'bg-success/[0.12] text-success ring-success/30',
  info: 'bg-primary/[0.12] text-primary ring-primary/30',
  muted: 'bg-white/[0.06] text-muted-foreground ring-white/10',
  danger: 'bg-error/[0.12] text-error ring-error/30',
  warning: 'bg-[#f5b74f]/[0.12] text-[#f5b74f] ring-[#f5b74f]/30',
  accent: 'bg-[image:var(--gradient-primary)] text-black ring-transparent',
};

const DOT_TONES: Record<PillTone, string> = {
  success: 'bg-success',
  info: 'bg-primary',
  muted: 'bg-muted-foreground',
  danger: 'bg-error',
  warning: 'bg-[#f5b74f]',
  accent: 'bg-black/60',
};

export function StatusPill({ tone, children }: { tone: PillTone; children: ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap ring-1 ring-inset',
        PILL_TONES[tone],
      )}
    >
      <span className={cn('size-1.5 rounded-full', DOT_TONES[tone])} aria-hidden="true" />
      {children}
    </span>
  );
}

/** Colour of the small chip next to an icon (overview cards, list sections). */
export const ICON_CHIP: Record<PillTone, string> = {
  success: 'bg-success/[0.14] text-success',
  info: 'bg-primary/[0.14] text-primary',
  muted: 'bg-white/[0.07] text-muted-foreground',
  danger: 'bg-error/[0.14] text-error',
  warning: 'bg-[#f5b74f]/[0.14] text-[#f5b74f]',
  accent: 'bg-[image:var(--gradient-primary)] text-black',
};

export function IconChip({
  tone,
  children,
  className,
}: {
  tone: PillTone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'flex size-10 shrink-0 items-center justify-center rounded-xl [&_svg]:size-5',
        ICON_CHIP[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
