import { useTranslations } from 'next-intl';

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';

import type { BookingMindsetter } from './types';

/** The "who am I booking" box at the top of the first two steps (Figma "Who" — name, then a muted line). */
export function WhoCard({
  mindsetter,
}: {
  mindsetter: Pick<BookingMindsetter, 'name' | 'avatarUrl'>;
}) {
  const t = useTranslations('booking');
  const initial = mindsetter.name.trim().charAt(0).toUpperCase();
  return (
    <div className="flex items-center gap-3 rounded-lg bg-card px-4 py-3 md:bg-white/[0.06]">
      <Avatar className="size-10">
        {mindsetter.avatarUrl ? <AvatarImage src={mindsetter.avatarUrl} alt="" /> : null}
        <AvatarFallback aria-hidden="true">{initial}</AvatarFallback>
      </Avatar>
      <div className="flex min-w-0 flex-col">
        <p className="truncate text-base">{mindsetter.name}</p>
        <p className="truncate text-tiny text-muted-foreground">{t('freeSession')}</p>
      </div>
    </div>
  );
}
