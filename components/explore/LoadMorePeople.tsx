'use client';

import { useTranslations } from 'next-intl';
import { type ReactNode, useState, useTransition } from 'react';

import { loadMoreCatalogPeople } from '@/app/[locale]/(app)/explore/actions';
import { PEOPLE_GRID_CLASS } from '@/components/explore/grid-classes';
import { PersonCard } from '@/components/explore/PersonCard';
import { Button } from '@/components/ui/button';
import type { CatalogFilters, CatalogKind, CatalogPerson } from '@/lib/catalog/types';

type LoadMorePeopleProps = {
  kind: CatalogKind;
  filters: CatalogFilters;
  /** How many cards the server already rendered (the `children`). */
  initialCount: number;
  total: number;
  /** The server-rendered first page of cards. */
  children: ReactNode;
};

/**
 * The card grid of the Mindsetters / Members tabs plus its "Load more" button. The first page
 * arrives as server-rendered children; further pages come from the `loadMoreCatalogPeople`
 * Server Action and are appended. The page keys this component by the query string, so a new
 * tab / search / filter starts again from the server's first page.
 */
export function LoadMorePeople({
  kind,
  filters,
  initialCount,
  total,
  children,
}: LoadMorePeopleProps) {
  const t = useTranslations('explore.loadMore');
  const [extra, setExtra] = useState<CatalogPerson[]>([]);
  const [knownTotal, setKnownTotal] = useState(total);
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();
  const shown = initialCount + extra.length;

  function loadMore() {
    setFailed(false);
    startTransition(async () => {
      try {
        const result = await loadMoreCatalogPeople({ kind, filters, offset: shown });
        if (!result.ok) {
          setFailed(true);
          return;
        }
        setKnownTotal(result.data.total);
        setExtra((current) => {
          const seen = new Set(current.map((person) => person.id));
          return [...current, ...result.data.people.filter((person) => !seen.has(person.id))];
        });
      } catch {
        setFailed(true);
      }
    });
  }

  return (
    <div className="flex flex-col gap-8">
      <div className={PEOPLE_GRID_CLASS}>
        {children}
        {extra.map((person) => (
          <PersonCard key={person.id} person={person} />
        ))}
      </div>
      {shown < knownTotal ? (
        <div className="flex flex-col items-center gap-3">
          {failed ? (
            <p role="alert" className="text-sm text-error">
              {t('error')}
            </p>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="lg"
            loading={pending}
            onClick={loadMore}
            className="w-full sm:w-[310px]"
          >
            {failed ? t('retry') : t('button')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
