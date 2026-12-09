'use client';

import { Save } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';

import {
  searchCatalogPeople,
  setCatalogPins,
} from '@/app/[locale]/(app)/admin/catalog-order/actions';
import { PeoplePicker } from '@/components/admin/PeoplePicker';
import { StatusPill } from '@/components/admin/ui';
import { useSectionDirtyGuard } from '@/components/dashboard/unsaved-changes';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/sonner';
import { useRouter } from '@/i18n/navigation';
import type { CatalogPinKind, CatalogPinPerson } from '@/lib/admin/queries';
import { CATALOG_PINS_MAX } from '@/lib/validation/admin';

const KINDS: CatalogPinKind[] = ['mindsetter', 'member'];

const ids = (people: CatalogPinPerson[]) => people.map((person) => person.id).join(',');

/**
 * Catalog order: for each kind (Mindsetters, Members) the people pinned to the front of the All
 * tab, picked by search, ordered with the arrows, saved per kind by `setCatalogPins`. One shared
 * unsaved-changes flag covers both lists (the cabinet's guard keeps a single flag).
 */
export function CatalogOrderEditor({
  initial,
}: {
  initial: Record<CatalogPinKind, CatalogPinPerson[]>;
}) {
  const t = useTranslations('admin.catalogOrder');
  const tErrors = useTranslations('admin.errors');
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [pending, setPending] = useState<CatalogPinKind | null>(null);
  const [lists, setLists] = useState(initial);
  const [saved, setSaved] = useState<Record<CatalogPinKind, string>>({
    mindsetter: ids(initial.mindsetter),
    member: ids(initial.member),
  });

  const dirty = (kind: CatalogPinKind) => ids(lists[kind]) !== saved[kind];
  useSectionDirtyGuard(KINDS.some(dirty));

  const onSave = (kind: CatalogPinKind) => {
    setPending(kind);
    startTransition(async () => {
      const result = await setCatalogPins({ kind, ids: lists[kind].map((person) => person.id) });
      setPending(null);
      if (result.ok) {
        toast.success(t('saved'));
        setSaved((state) => ({ ...state, [kind]: ids(lists[kind]) }));
        router.refresh();
      } else {
        toast.error(result.error.message || tErrors('generic'));
      }
    });
  };

  return (
    <div className="flex flex-col gap-6">
      {KINDS.map((kind) => (
        <div key={kind} className="flex flex-col gap-3">
          <PeoplePicker
            headingLevel="h2"
            chosen={lists[kind]}
            onChange={(people) => setLists((state) => ({ ...state, [kind]: people }))}
            search={async (q) => {
              const result = await searchCatalogPeople({ kind, q });
              return result.ok ? result.data : [];
            }}
            warning={(person) => (person.inCatalog ? null : t('notInCatalog'))}
            max={CATALOG_PINS_MAX}
            labels={{
              title: t(`kinds.${kind}.title`),
              hint: t(`kinds.${kind}.hint`),
              empty: t(`kinds.${kind}.empty`),
              search: t(`kinds.${kind}.search`),
              noResults: t(`kinds.${kind}.noResults`),
              moveUp: t('moveUp'),
              moveDown: t('moveDown'),
              remove: t('remove'),
              limit: t('limit', { max: CATALOG_PINS_MAX }),
            }}
          />
          <div className="flex items-center justify-between gap-4">
            <span className="text-sm text-muted-foreground">
              {dirty(kind) ? <StatusPill tone="warning">{t('unsaved')}</StatusPill> : null}
              {lists[kind].some((person) => !person.inCatalog) ? (
                <span className="block pt-1 text-xs">{t('notInCatalogHint')}</span>
              ) : null}
            </span>
            <Button
              type="button"
              size="sm"
              className="h-11 shrink-0 px-5 text-sm"
              disabled={isPending || !dirty(kind)}
              onClick={() => onSave(kind)}
            >
              <Save aria-hidden="true" />
              {pending === kind ? t('saving') : t('save')}
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
