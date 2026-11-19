import Image from 'next/image';
import { useTranslations } from 'next-intl';

import { NotYetAvailable } from '@/components/ui/not-yet-available';
import { Link } from '@/i18n/navigation';
import { catalogHref } from '@/lib/catalog/params';

const CARD =
  'relative flex h-[92px] w-full overflow-hidden rounded-xl border border-border/60 bg-card p-4 text-left transition-colors hover:border-primary/60 md:h-[300px] md:rounded-2xl md:p-6';

type PromoKey = 'sessions' | 'events' | 'community';

function PromoBody({ id, image }: { id: PromoKey; image: string }) {
  const t = useTranslations('explore.promo');
  return (
    <>
      <span className="relative z-10 flex max-w-[62%] flex-col gap-1 md:max-w-[370px] md:gap-2">
        <span className="text-base leading-tight font-bold text-foreground md:font-display md:text-m md:leading-[1.3] md:font-normal">
          {t(`${id}.title`)}
        </span>
        <span className="line-clamp-2 text-[12px] leading-[1.35] text-muted-foreground md:line-clamp-3 md:text-[14px] md:leading-[19px]">
          <span className="md:hidden">{t(`${id}.bodyMobile`)}</span>
          <span className="hidden md:inline">{t(`${id}.body`)}</span>
        </span>
      </span>
      {/* The exported art has an opaque near-black backdrop. `screen` lets the tile's own colour
          show through it and the radial mask fades the rectangle's edges, so the picture blends
          into the tile the way it does in Figma (image 69/71/72: 397×224, 10px bleed at the bottom).
          Above the fold, hence `priority`. */}
      <Image
        src={image}
        alt=""
        width={836}
        height={448}
        priority
        sizes="(min-width: 768px) 400px, 120px"
        className="pointer-events-none absolute top-1/2 right-2 h-auto w-[34%] max-w-none -translate-y-1/2 mix-blend-screen [mask-image:radial-gradient(ellipse_68%_68%_at_50%_50%,#000_55%,transparent_100%)] md:top-auto md:right-auto md:bottom-[-10px] md:left-[2.6%] md:w-[94.7%] md:translate-y-0"
      />
    </>
  );
}

/**
 * The three static promo blocks above the tabs — Figma `1561:21256` / `1561:21262` / `1561:21267`
 * (419×300 each on desktop; 343×92 rows with the art on the right on mobile, `1796:40412`). The
 * illustrations were exported from the same nodes (`image 69` / `71` / `72`) into
 * `public/images/explore/`.
 */
export function PromoBlocks() {
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3 md:gap-5">
      <Link href={catalogHref('mindsetters')} className={CARD}>
        <PromoBody id="sessions" image="/images/explore/promo-sessions.webp" />
      </Link>
      <NotYetAvailable feature="events" className="w-full rounded-xl md:rounded-2xl">
        <span className={CARD}>
          <PromoBody id="events" image="/images/explore/promo-events.webp" />
        </span>
      </NotYetAvailable>
      <Link href={catalogHref('members')} className={CARD}>
        <PromoBody id="community" image="/images/explore/promo-community.webp" />
      </Link>
    </div>
  );
}
