import { getTranslations, setRequestLocale } from 'next-intl/server';

import {
  AppliedFilterChips,
  CatalogFiltersControl,
  CatalogFiltersLayout,
} from '@/components/explore/CatalogFilters';
import { CatalogRequestForm } from '@/components/explore/CatalogRequestForm';
import { CatalogSearch } from '@/components/explore/CatalogSearch';
import { CatalogTabs } from '@/components/explore/CatalogTabs';
import { EmptyState } from '@/components/explore/EmptyState';
import { PEOPLE_GRID_CLASS } from '@/components/explore/grid-classes';
import { LoadMorePeople } from '@/components/explore/LoadMorePeople';
import { PersonCard } from '@/components/explore/PersonCard';
import { PreviewRow } from '@/components/explore/PreviewRow';
import { PromoBlocks } from '@/components/explore/PromoBlocks';
import { Button } from '@/components/ui/button';
import { NotYetAvailable } from '@/components/ui/not-yet-available';
import { Link } from '@/i18n/navigation';
import { pageTitle } from '@/i18n/page-metadata';
import { activeFilterCount, catalogHref, parseCatalogParams } from '@/lib/catalog/params';
import { loadCatalogCountries, loadCatalogPeople } from '@/lib/catalog/query';
import {
  CATALOG_PAGE_SIZE,
  CATALOG_PREVIEW_SIZE,
  type CatalogCountryOption,
  type CatalogKind,
} from '@/lib/catalog/types';
import { createClient } from '@/lib/supabase/server';

/**
 * The three intro cards (Book 1-on-1 Sessions / Join Events / Who else in community) are hidden for
 * now (owner, 23.12.2026). Set to true to show them again on the All tab.
 */
const SHOW_PROMO_BLOCKS: boolean = false;

type ExplorePageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: ExplorePageProps) {
  const { locale } = await params;
  return pageTitle(locale, 'explore', 'metaTitle');
}

/** Both kinds' countries for the All tab: one option per code, the people counts added up. */
function mergeCountries(lists: CatalogCountryOption[][]): CatalogCountryOption[] {
  const byCode = new Map<string, CatalogCountryOption>();
  for (const country of lists.flat()) {
    const known = byCode.get(country.code);
    byCode.set(
      country.code,
      known ? { ...known, people: known.people + country.people } : { ...country },
    );
  }
  return [...byCode.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * "Explore Mindsetis" — the people catalog (Figma `1532:18549` "Page · Catalog - Default" for All,
 * `1413:18783` / `1532:20744` for the Mindsetters / Members tabs, `1796:*` on mobile). Step 1: the
 * people tabs, search and filters, and the "Didn't find…" request form (All tab only);
 * Events, AI search and autocomplete come later. Everything is driven by the URL (`parseCatalogParams`), so every state is a link.
 */
export default async function ExplorePage({ params, searchParams }: ExplorePageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const { tab, filters } = parseCatalogParams(await searchParams);
  const t = await getTranslations('explore');
  // The request form (All tab only) pre-fills the signed-in visitor's email.
  const defaultEmail =
    tab === 'all' ? ((await (await createClient()).auth.getUser()).data.user?.email ?? '') : '';

  const limitFor = (kind: CatalogKind): number => {
    if (tab === 'all') return CATALOG_PREVIEW_SIZE[kind];
    // The tab that is not open only needs its counter.
    return (kind === 'mindsetter') === (tab === 'mindsetters') ? CATALOG_PAGE_SIZE : 1;
  };
  const [mindsetters, members, countries] = await Promise.all([
    loadCatalogPeople('mindsetter', filters, {
      limit: limitFor('mindsetter'),
      pinnedFirst: tab === 'all',
    }),
    loadCatalogPeople('member', filters, { limit: limitFor('member'), pinnedFirst: tab === 'all' }),
    tab === 'all'
      ? Promise.all([loadCatalogCountries('mindsetter'), loadCatalogCountries('member')]).then(
          mergeCountries,
        )
      : loadCatalogCountries(tab === 'mindsetters' ? 'mindsetter' : 'member'),
  ]);

  const filtered = filters.q !== '' || activeFilterCount(filters) > 0;
  const queryKey = catalogHref(tab, filters);
  const title = t(`title.${tab}`);
  const breadcrumbLeaf = t(`breadcrumb.${tab === 'all' ? 'explore' : tab}`);

  const pagedTab =
    tab === 'mindsetters'
      ? { kind: 'mindsetter' as const, page: mindsetters }
      : tab === 'members'
        ? { kind: 'member' as const, page: members }
        : null;

  return (
    <CatalogFiltersLayout tab={tab} filters={filters} countries={countries}>
      <header className="flex flex-col gap-3 md:gap-4">
        <nav aria-label={t('breadcrumb.label')} className="text-tiny text-muted-foreground">
          <Link href="/" className="hover:text-foreground">
            {t('breadcrumb.home')}
          </Link>
          {'  /  '}
          <span aria-current="page">{breadcrumbLeaf}</span>
        </nav>
        <h1 className="font-display text-[32px] leading-none text-foreground md:text-h3">
          {title}
        </h1>
        {tab === 'all' ? (
          <p className="max-w-[760px] text-base leading-[22px] text-muted-foreground md:text-[14px] md:leading-[19px] md:text-foreground">
            {t('subtitle')}
          </p>
        ) : null}
      </header>

      {SHOW_PROMO_BLOCKS && tab === 'all' ? <PromoBlocks /> : null}

      <div className="flex flex-col gap-6">
        <CatalogTabs tab={tab} filters={filters} />

        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 md:grid-cols-[minmax(0,1fr)_auto_auto] md:gap-5">
          {/* Keyed by the whole URL state: after a tab / filter change the box shows what is
              applied, never text that was typed but not submitted. */}
          <CatalogSearch key={queryKey} tab={tab} filters={filters} />
          <NotYetAvailable feature="aiSearch" className="rounded-lg">
            <Button asChild variant="primaryOutline" size="lg">
              <span>
                <span aria-hidden="true">✦</span>
                <span className="sm:hidden">{t('aiSearchShort')}</span>
                <span className="max-sm:hidden">{t('aiSearch')}</span>
              </span>
            </Button>
          </NotYetAvailable>
          <div className="col-span-2 md:col-span-1">
            <CatalogFiltersControl filters={filters} />
          </div>
        </div>

        <AppliedFilterChips tab={tab} filters={filters} countries={countries} />
      </div>

      {pagedTab ? (
        pagedTab.page.people.length === 0 ? (
          <EmptyState tab={tab} filtered={filtered} />
        ) : (
          <LoadMorePeople
            key={queryKey}
            kind={pagedTab.kind}
            filters={filters}
            initialCount={pagedTab.page.people.length}
            total={pagedTab.page.total}
          >
            {pagedTab.page.people.map((person) => (
              <PersonCard key={person.id} person={person} />
            ))}
          </LoadMorePeople>
        )
      ) : mindsetters.people.length === 0 && members.people.length === 0 ? (
        <EmptyState tab={tab} filtered={filtered} />
      ) : (
        <div className="flex flex-col gap-12 md:gap-16">
          {mindsetters.people.length > 0 ? (
            <PreviewRow
              title={t('sections.mindsetters')}
              seeAllLabel={t('sections.seeAllMindsetters')}
              seeAllHref={catalogHref('mindsetters', filters)}
              people={mindsetters.people}
              gridClassName={PEOPLE_GRID_CLASS}
            />
          ) : null}
          {members.people.length > 0 ? (
            <PreviewRow
              title={t('sections.members')}
              seeAllLabel={t('sections.seeAllMembers')}
              seeAllHref={catalogHref('members', filters)}
              people={members.people}
              gridClassName={PEOPLE_GRID_CLASS}
            />
          ) : null}
        </div>
      )}

      {tab === 'all' ? <CatalogRequestForm context={queryKey} defaultEmail={defaultEmail} /> : null}
    </CatalogFiltersLayout>
  );
}
