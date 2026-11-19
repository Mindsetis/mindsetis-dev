import { ArrowLeft, ExternalLink, PanelsTopLeft } from 'lucide-react';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { HomeBlockEditor } from '@/components/admin/home/HomeBlockEditor';
import { AdminPageHeader } from '@/components/admin/ui';
import { GuardedLink } from '@/components/dashboard/GuardedLink';
import { Link } from '@/i18n/navigation';
import { listHomeBlocksForAdmin, listMindsetterOptions } from '@/lib/admin/queries';
import {
  type Bilingual,
  HOME_BLOCKS,
  type HomeBlock,
  type HomeBlockContent,
  listsOfBlock,
  pathInBlock,
  TOP_MINDSETTERS_CARDS,
} from '@/lib/home-content/catalog';
import { builtInListItems, textFieldsOfBlock } from '@/lib/home-content/defaults';

type AdminHomeBlockPageProps = { params: Promise<{ locale: string; block: string }> };

/** `cards.2.description` → `Cards › 3 › Description` (positions shown from 1). */
function humanize(path: string): string {
  return path
    .split('.')
    .map((segment) =>
      /^\d+$/.test(segment)
        ? `#${Number(segment) + 1}`
        : segment
            .replace(/([a-z])([A-Z])/g, '$1 $2')
            .toLowerCase()
            .replace(/^./, (first) => first.toUpperCase()),
    )
    .join(' › ');
}

/**
 * Admin → Home page → one block: every text of the block in English and Spanish, its lists
 * (cards, questions, chips) and, for two blocks, an extra: the "What is Mindsetis" video link and
 * the Top Mindsetters people. Saves the whole block at once (`saveHomeBlock`).
 */
export default async function AdminHomeBlockPage({ params }: AdminHomeBlockPageProps) {
  const { locale, block: rawBlock } = await params;
  setRequestLocale(locale);
  if (!(HOME_BLOCKS as readonly string[]).includes(rawBlock)) notFound();
  const block = rawBlock as HomeBlock;

  const t = await getTranslations('admin.home');
  const rows = await listHomeBlocksForAdmin();
  const content = (rows.get(block)?.content ?? {}) as HomeBlockContent;
  const savedTexts = content.texts ?? {};

  const fields = textFieldsOfBlock(block).map((field) => {
    const saved: Bilingual = savedTexts[field.path] ?? {};
    return {
      path: field.path,
      label: humanize(pathInBlock(field.path)),
      group: field.path.split('.').length > 2 ? humanize(field.path.split('.')[1]!) : '',
      en: field.en,
      es: field.es,
      long: field.long,
      value: { en: saved.en ?? '', es: saved.es ?? '' },
    };
  });

  const lists = listsOfBlock(block).map((list) => ({
    def: list,
    title: t(`lists.${list.path.replace('.', '_') as 'faq_items'}`),
    items: content.lists?.[list.path] ?? builtInListItems(list),
    builtIn: builtInListItems(list),
  }));

  const people =
    block === 'topMindsetters'
      ? await listMindsetterOptions(content.mindsetterIds ?? [])
      : undefined;

  // Built-in Top Mindsetters cards, named as they read now (edited English name, else built-in).
  const nameAt = (path: string) => {
    const field = fields.find((item) => item.path === path);
    return field ? field.value.en.trim() || field.en : '';
  };
  const cardLinks =
    block === 'topMindsetters'
      ? Array.from({ length: TOP_MINDSETTERS_CARDS }, (_, index) => ({
          name: nameAt(
            index === 0 ? 'topMindsetters.sample.name' : `topMindsetters.people.${index - 1}.name`,
          ),
          value: content.cardLinks?.[index] ?? '',
        }))
      : undefined;

  return (
    <div className="flex flex-col gap-6">
      <GuardedLink
        href="/admin/home"
        className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-primary"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        {t('editor.back')}
      </GuardedLink>

      <AdminPageHeader
        title={t(`blocks.${block}`)}
        description={t('description')}
        icon={<PanelsTopLeft />}
        actions={
          <Link
            href="/"
            target="_blank"
            className="inline-flex h-10 items-center gap-2 rounded-lg px-4 text-sm font-medium text-foreground ring-1 ring-white/15 transition-colors hover:bg-white/[0.06] hover:ring-white/30"
          >
            {t('openSite')}
            <ExternalLink className="size-4" aria-hidden="true" />
          </Link>
        }
      />

      <HomeBlockEditor
        block={block}
        fields={fields}
        lists={lists}
        videoUrl={block === 'whatIsMindsetis' ? (content.videoUrl ?? '') : undefined}
        people={people}
        cardLinks={cardLinks}
      />
    </div>
  );
}
