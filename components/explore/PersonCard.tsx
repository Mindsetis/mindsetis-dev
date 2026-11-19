import { useTranslations } from 'next-intl';

import { BriefcaseFillIcon } from '@/components/icons/briefcase-fill-icon';
import { CheckCircleFillIcon } from '@/components/icons/check-circle-fill-icon';
import { LanguageBubbleIcon, LocationPinIcon } from '@/components/icons/profile-meta-icons';
import { Link } from '@/i18n/navigation';
import type { CatalogPerson } from '@/lib/catalog/types';
import { cn } from '@/lib/utils';

const MAX_TOPICS = 2;
const MAX_LANGUAGES = 2;

type PersonCardProps = {
  person: CatalogPerson;
  className?: string;
};

/**
 * One catalog card — Figma `mindsetter card` (`1555:18767`, 310×466: 8 padding, 280 photo, 16 gap, 12 between blocks, 50 for the meta block) / `member card`
 * (`1556:18852`, 310×430) and their mobile twins (`1795:39744` / `1795:39778`, 343 wide). The whole
 * card is the link to the person's page. Fields the person has not filled in simply drop out of
 * the card; the heart (favourites) of the design is a later step.
 */
export function PersonCard({ person, className }: PersonCardProps) {
  const t = useTranslations('explore.card');
  const { role, company } = person;
  const roleLine = role && company ? t('roleAtCompany', { role, company }) : (role ?? company);
  const topics = person.topics.slice(0, MAX_TOPICS);
  const extraTopics = person.topics.length - topics.length;
  const languages = person.languageCodes.slice(0, MAX_LANGUAGES).join(' / ');
  const extraLanguages = person.languageCodes.length - MAX_LANGUAGES;
  const industries = person.industryLabels.join(', ');
  const hasMeta = Boolean(industries || person.location || languages);

  return (
    <Link
      href={person.href}
      className={cn(
        'flex h-full min-w-0 flex-col gap-4 rounded-2xl border border-transparent bg-card p-2 text-left transition-colors hover:bg-[#222] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        // Mindsetter: 1px "gradient / brand" stroke (#c3e4fa → #79b9e3 → #21b8e6) + a soft cyan glow;
        // Member: no stroke in the design.
        person.kind === 'mindsetter' &&
          'shadow-[0_4px_12px_rgba(111,186,237,0.2)] [background:linear-gradient(var(--color-card),var(--color-card))_padding-box,linear-gradient(135deg,#c3e4fa,#79b9e3_50%,#21b8e6)_border-box] hover:[background:linear-gradient(#222,#222)_padding-box,linear-gradient(135deg,#c3e4fa,#79b9e3_50%,#21b8e6)_border-box]',
        className,
      )}
    >
      <div className="relative">
        {person.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- profile photo from storage
          <img
            src={person.avatarUrl}
            alt=""
            loading="lazy"
            className="aspect-[327/280] sm:aspect-[294/280] w-full rounded-lg object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="flex aspect-[327/280] sm:aspect-[294/280] w-full items-center justify-center rounded-lg bg-[#222] font-display text-[56px] text-white/30"
          >
            {Array.from(person.name)[0]}
          </span>
        )}
        {person.isVerified ? (
          <span className="absolute top-4 left-4 inline-flex h-6 items-center gap-1 rounded-full bg-success px-2 text-success-foreground">
            <CheckCircleFillIcon className="size-3" />
            <span className="text-[14px] leading-[19px]">{t('verified')}</span>
          </span>
        ) : null}
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-3 px-2 pb-2">
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-display text-m leading-[29px] text-foreground">
            {person.name}
          </span>
          {roleLine ? (
            <span className="truncate text-[14px] leading-[19px] text-muted-foreground">
              {roleLine}
            </span>
          ) : null}
        </div>

        {topics.length > 0 ? (
          <div className="flex min-w-0 items-center gap-1">
            {topics.map((topic) => (
              <span
                key={topic}
                className="min-w-0 truncate rounded-full border border-border px-3 text-[14px] leading-6 text-foreground"
              >
                {topic}
              </span>
            ))}
            {extraTopics > 0 ? (
              <span className="shrink-0 rounded-full border border-border px-3 text-[14px] leading-6 text-foreground">
                {t('topicsMore', { count: extraTopics })}
              </span>
            ) : null}
          </div>
        ) : null}

        {hasMeta ? (
          <div className="mt-auto flex min-h-[50px] flex-col gap-1 border-t border-[#2a2a2a] pt-[7px] text-[14px] leading-[19px] text-foreground">
            {industries ? (
              <span className="flex min-w-0 items-center gap-1">
                <BriefcaseFillIcon className="size-3.5 shrink-0 text-primary" />
                <span className="truncate">{industries}</span>
              </span>
            ) : null}
            {person.location || languages ? (
              <span className="flex min-w-0 items-center gap-3">
                {person.location ? (
                  <span className="flex min-w-0 items-center gap-1">
                    <LocationPinIcon className="size-3.5 shrink-0 text-primary" />
                    <span className="truncate">{person.location}</span>
                  </span>
                ) : null}
                {languages ? (
                  <span className="flex shrink-0 items-center gap-1">
                    <LanguageBubbleIcon className="size-3.5 shrink-0 text-primary" />
                    {extraLanguages > 0
                      ? t('languagesMore', { codes: languages, count: extraLanguages })
                      : languages}
                  </span>
                ) : null}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </Link>
  );
}
