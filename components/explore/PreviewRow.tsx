import { ArrowRight } from 'lucide-react';

import { PersonCard } from '@/components/explore/PersonCard';
import { Link } from '@/i18n/navigation';
import type { CatalogPerson } from '@/lib/catalog/types';
import { cn } from '@/lib/utils';

type PreviewRowProps = {
  title: string;
  seeAllLabel: string;
  seeAllHref: string;
  people: CatalogPerson[];
  gridClassName: string;
};

const SEE_ALL_CLASS =
  'items-center justify-center gap-2 rounded-lg border border-border text-sm font-bold text-foreground transition-colors hover:border-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

function SeeAllContent({ label }: { label: string }) {
  return (
    <>
      {label}
      <span
        aria-hidden="true"
        className="flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground"
      >
        <ArrowRight className="size-3" />
      </span>
    </>
  );
}

/**
 * One row of the All tab: heading + "See all …" + the first few cards. On a phone the design
 * shows two cards per row and the "See all …" button full-width below them (`1796:40412`); on
 * desktop it sits next to the heading.
 */
export function PreviewRow({
  title,
  seeAllLabel,
  seeAllHref,
  people,
  gridClassName,
}: PreviewRowProps) {
  return (
    <section className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-4">
        <h2 className="font-display text-[24px] leading-none text-foreground md:text-l">{title}</h2>
        <Link
          href={seeAllHref}
          className={cn(SEE_ALL_CLASS, 'hidden h-11 shrink-0 px-4 md:inline-flex')}
        >
          <SeeAllContent label={seeAllLabel} />
        </Link>
      </div>
      <div className={gridClassName}>
        {people.map((person, index) => (
          <PersonCard
            key={person.id}
            person={person}
            className={cn(index >= 2 && 'max-md:hidden')}
          />
        ))}
      </div>
      <Link href={seeAllHref} className={cn(SEE_ALL_CLASS, 'flex h-[52px] w-full md:hidden')}>
        <SeeAllContent label={seeAllLabel} />
      </Link>
    </section>
  );
}
