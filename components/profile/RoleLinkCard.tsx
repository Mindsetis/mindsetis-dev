'use client';

import { useEffect, useRef, useState } from 'react';

import { RoleLinkIcon } from '@/components/icons/mindsetter-eyebrow-icons';
import { cn } from '@/lib/utils';
import type { RoleLink } from '@/lib/validation/mindsetter';
import { youtubeThumbnailCandidates } from '@/lib/video-embed';

import { isSafeHttpUrl } from './MemberProfileView';
import styles from './MindsetterProfileView.module.css';

/** Narrower than this, a page's "picture" is really its logo (LinkedIn and Instagram give a
 * 150–200px square): stretched over the card it turns to mush, so it is shown as the icon. */
const MIN_PICTURE_WIDTH = 240;

/**
 * One link under a role: its label and a 170px thumbnail, both opening the page.
 *
 * The thumbnail is the page's own share picture. Not every page has one, some sites refuse to be
 * read by a server at all, and Instagram/LinkedIn picture addresses expire, so a link without a
 * working picture gets a dark card of the same size with the site's icon and domain instead.
 *
 * SECURITY (do not regress): the caller passes only links whose `url` is http(s); the stored
 * picture and icon addresses are re-checked here before they reach an `<img src>`.
 */
export function RoleLinkCard({ link, learnMoreLabel }: { link: RoleLink; learnMoreLabel: string }) {
  const { origin, hostname } = new URL(link.url);
  const domain = hostname.replace(/^www\./, '');
  // The link's own title — scraped from the page, or whatever the Mindsetter typed over it in the
  // picker (both live in `ogTitle`).
  const label = link.ogTitle?.trim() || domain || learnMoreLabel;

  // A YouTube cover follows from the address, so it needs no saved preview: links added before
  // YouTube pages could be read get one too.
  const youtubeCovers = youtubeThumbnailCandidates(link.url);
  const savedPicture = isSafeHttpUrl(link.ogImage) ? link.ogImage : undefined;
  const pictures = youtubeCovers.length > 0 ? youtubeCovers : savedPicture ? [savedPicture] : [];
  const [rejected, setRejected] = useState<readonly string[]>([]);
  const [logo, setLogo] = useState<string>();
  const picture = pictures.find((src) => !rejected.includes(src));

  function reject(src: string) {
    setRejected((previous) => [...previous, src]);
  }

  return (
    <a
      href={link.url}
      target="_blank"
      rel="noopener noreferrer"
      className="group flex min-w-0 flex-col gap-2"
    >
      <span
        className={cn(
          'inline-flex w-fit max-w-full items-center gap-1 text-base font-bold',
          styles.roleLinkText,
        )}
      >
        <RoleLinkIcon className="size-4 shrink-0" />
        <span className="truncate">{label}</span>
      </span>

      {picture ? (
        <RemoteImage
          key={picture}
          src={picture}
          // The hairline keeps the edges of a black picture visible on the black page.
          className="h-[170px] w-full rounded-xl border border-white/10 object-cover"
          onReady={(width) => {
            if (width >= MIN_PICTURE_WIDTH) return;
            reject(picture);
            // YouTube's small one is its "no such picture" placeholder, not a logo.
            if (youtubeCovers.length === 0) setLogo(picture);
          }}
          onFail={() => reject(picture)}
        />
      ) : (
        <span className="flex h-[170px] w-full flex-col items-center justify-center gap-3 rounded-xl bg-card px-4 transition-colors group-hover:bg-[#242424]">
          <SiteIcon candidates={[logo, link.favicon, `${origin}/favicon.ico`]} />
          {/* Without a title the domain is already the label above. */}
          {label !== domain && (
            <span className="max-w-full truncate text-tiny text-muted-foreground">{domain}</span>
          )}
        </span>
      )}
    </a>
  );
}

/** The site's icon on a light tile (icons are drawn for a light browser tab, and a black one would
 * vanish on the dark card). Tries each address in turn, then settles for the link glyph. */
function SiteIcon({ candidates }: { candidates: (string | undefined)[] }) {
  const [failed, setFailed] = useState<readonly string[]>([]);
  const src = candidates.find(
    (candidate): candidate is string => isSafeHttpUrl(candidate) && !failed.includes(candidate),
  );

  return (
    <span className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white">
      {src ? (
        <RemoteImage
          // A new element per address: the previous one's "failed" state must not carry over.
          key={src}
          src={src}
          className="size-10 object-contain"
          onFail={() => setFailed((previous) => [...previous, src])}
        />
      ) : (
        <RoleLinkIcon className="size-6" />
      )}
    </span>
  );
}

/**
 * A third-party image that reports how it loaded. The `<img>` is server-rendered, so it can load or
 * fail before hydration, when React's handlers aren't there yet; the finished state is read once
 * after mount for that case (same as `PromoVideoPlayer`'s cover).
 */
function RemoteImage({
  src,
  className,
  onReady,
  onFail,
}: {
  src: string;
  className: string;
  onReady?: (naturalWidth: number) => void;
  onFail: () => void;
}) {
  const ref = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const img = ref.current;
    if (!img?.complete) return;
    if (img.naturalWidth === 0) onFail();
    else onReady?.(img.naturalWidth);
    // Mount only: later loads reach the handlers below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    // Hotlinked third-party image, not a local/optimizable asset.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={ref}
      src={src}
      alt=""
      // Some sites refuse pictures to other sites by referrer, and they have no need to know whose
      // profile is being viewed.
      referrerPolicy="no-referrer"
      className={className}
      onLoad={(event) => onReady?.(event.currentTarget.naturalWidth)}
      onError={onFail}
    />
  );
}
