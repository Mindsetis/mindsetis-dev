'use client';

import { ArrowDown, ArrowUp, Plus, Search, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';

import { ADMIN_FIELD, ADMIN_PANEL, StatusPill } from '@/components/admin/ui';
import { AccountAvatar } from '@/components/layout/AccountAvatar';
import { cn } from '@/lib/utils';

/** What the picker needs to show one person; callers may carry more (it is passed back as-is). */
export type PickerPerson = {
  id: string;
  name: string;
  username: string;
  avatarUrl: string | null;
};

export type PeoplePickerLabels = {
  title: string;
  hint: string;
  /** Shown instead of the list while nobody is picked. */
  empty: string;
  /** Placeholder + accessible name of the search box. */
  search: string;
  noResults: string;
  moveUp: string;
  moveDown: string;
  remove: string;
  /** Shown instead of the search box once `max` people are picked. */
  limit?: string;
};

const ICON_BUTTON =
  'inline-flex size-9 items-center justify-center rounded-lg text-muted-foreground ring-1 ring-white/10 transition-colors hover:bg-white/[0.06] hover:text-foreground disabled:pointer-events-none disabled:opacity-30 [&_svg]:size-4';

function move<T>(items: T[], from: number, to: number): T[] {
  if (to < 0 || to >= items.length || from < 0 || from >= items.length) return items;
  const next = [...items];
  const [item] = next.splice(from, 1) as [T];
  next.splice(to, 0, item);
  return next;
}

/**
 * An ordered list of people the admin picks by searching, reorders with the arrows and removes —
 * shared by the home page's Top Mindsetters row and the catalog order. `search` runs the Server
 * Action of the caller (debounced here); `warning` returns a short pill text for a person who
 * won't actually show (hidden page, not in the catalog), or null.
 */
export function PeoplePicker<T extends PickerPerson>({
  chosen,
  onChange,
  search,
  warning,
  max,
  labels,
  headingLevel = 'h2',
}: {
  chosen: T[];
  onChange: (people: T[]) => void;
  search: (q: string) => Promise<T[]>;
  warning?: (person: T) => string | null;
  max?: number;
  labels: PeoplePickerLabels;
  headingLevel?: 'h2' | 'h3';
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<T[]>([]);
  const [searched, setSearched] = useState(false);
  const Heading = headingLevel;

  useEffect(() => {
    const q = query.trim();
    if (!q) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const found = await search(q);
      if (cancelled) return;
      setResults(found);
      setSearched(true);
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // `search` is a stable Server Action wrapper at the call sites; re-running on its identity
    // would restart the debounce on every parent render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const chosenIds = new Set(chosen.map((person) => person.id));
  const showResults = query.trim().length > 0;
  const full = max !== undefined && chosen.length >= max;

  return (
    <section className={cn(ADMIN_PANEL, 'flex flex-col gap-4 p-5 sm:p-6')}>
      <div className="flex flex-col gap-1">
        <Heading className="flex items-center gap-2 text-base font-bold">
          {labels.title}
          <span className="rounded-full bg-white/[0.08] px-2.5 py-0.5 text-xs font-medium">
            {max !== undefined ? `${chosen.length} / ${max}` : chosen.length}
          </span>
        </Heading>
        <p className="text-sm text-muted-foreground">{labels.hint}</p>
      </div>

      {chosen.length === 0 ? (
        <p className="rounded-xl bg-white/[0.03] p-4 text-sm text-muted-foreground">
          {labels.empty}
        </p>
      ) : (
        <ol className="flex flex-col gap-2">
          {chosen.map((person, index) => {
            const flag = warning?.(person) ?? null;
            return (
              <li
                key={person.id}
                className="flex items-center justify-between gap-3 rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/[0.06]"
              >
                <span className="flex min-w-0 items-center gap-3">
                  <span className="w-5 shrink-0 text-center text-sm font-bold text-primary">
                    {index + 1}
                  </span>
                  <AccountAvatar
                    avatarUrl={person.avatarUrl}
                    displayName={person.name}
                    className="size-9 shrink-0"
                  />
                  <span className="flex min-w-0 flex-col items-start gap-0.5">
                    <span className="max-w-full truncate text-sm font-bold">{person.name}</span>
                    <span className="max-w-full truncate text-xs text-muted-foreground">
                      @{person.username}
                    </span>
                    {flag ? <StatusPill tone="warning">{flag}</StatusPill> : null}
                  </span>
                </span>
                <span className="flex shrink-0 gap-1.5">
                  <button
                    type="button"
                    className={ICON_BUTTON}
                    aria-label={labels.moveUp}
                    disabled={index === 0}
                    onClick={() => onChange(move(chosen, index, index - 1))}
                  >
                    <ArrowUp />
                  </button>
                  <button
                    type="button"
                    className={ICON_BUTTON}
                    aria-label={labels.moveDown}
                    disabled={index === chosen.length - 1}
                    onClick={() => onChange(move(chosen, index, index + 1))}
                  >
                    <ArrowDown />
                  </button>
                  <button
                    type="button"
                    className={cn(ICON_BUTTON, 'hover:bg-error/10 hover:text-error')}
                    aria-label={labels.remove}
                    onClick={() => onChange(chosen.filter((p) => p.id !== person.id))}
                  >
                    <Trash2 />
                  </button>
                </span>
              </li>
            );
          })}
        </ol>
      )}

      {full && labels.limit ? (
        <p className="text-sm text-muted-foreground">{labels.limit}</p>
      ) : (
        <>
          <label className="relative">
            <span className="sr-only">{labels.search}</span>
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                if (!event.target.value.trim()) {
                  setResults([]);
                  setSearched(false);
                }
              }}
              placeholder={labels.search}
              className={cn(ADMIN_FIELD, 'pl-9')}
            />
          </label>
          {showResults && searched ? (
            results.length === 0 ? (
              <p className="text-sm text-muted-foreground">{labels.noResults}</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {results.map((person) => {
                  const flag = warning?.(person) ?? null;
                  return (
                    <li key={person.id}>
                      <button
                        type="button"
                        disabled={chosenIds.has(person.id)}
                        onClick={() => onChange([...chosen, person])}
                        className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-white/[0.05] disabled:opacity-40"
                      >
                        <span className="flex min-w-0 items-center gap-3">
                          <AccountAvatar
                            avatarUrl={person.avatarUrl}
                            displayName={person.name}
                            className="size-8 shrink-0"
                          />
                          <span className="truncate text-sm">
                            {person.name}{' '}
                            <span className="text-muted-foreground">@{person.username}</span>
                          </span>
                          {flag ? <StatusPill tone="warning">{flag}</StatusPill> : null}
                        </span>
                        <Plus className="size-4 shrink-0 text-primary" aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )
          ) : null}
        </>
      )}
    </section>
  );
}
