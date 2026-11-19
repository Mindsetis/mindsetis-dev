'use client';

import { ArrowDown, ArrowUp, Plus, RotateCcw, Save, Search, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useState, useTransition } from 'react';

import {
  type MindsetterOption,
  saveHomeBlock,
  searchMindsetters,
} from '@/app/[locale]/(app)/admin/home/actions';
import { ADMIN_FIELD, ADMIN_PANEL, StatusPill } from '@/components/admin/ui';
import { useSectionDirtyGuard } from '@/components/dashboard/unsaved-changes';
import { AccountAvatar } from '@/components/layout/AccountAvatar';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/sonner';
import { useRouter } from '@/i18n/navigation';
import {
  AMBASSADOR_COUNTRIES,
  AMBASSADOR_REGIONS,
  type Bilingual,
  type HomeBlock,
  type HomeListDef,
  type HomeListItem,
} from '@/lib/home-content/catalog';
import { cn } from '@/lib/utils';

type Field = {
  path: string;
  label: string;
  group: string;
  en: string;
  es: string;
  long: boolean;
  value: { en: string; es: string };
};

type ListProp = {
  def: HomeListDef;
  title: string;
  items: HomeListItem[];
  builtIn: HomeListItem[];
};

type HomeBlockEditorProps = {
  block: HomeBlock;
  fields: Field[];
  lists: ListProp[];
  /** whatIsMindsetis only. */
  videoUrl?: string;
  /** topMindsetters only. */
  people?: MindsetterOption[];
  /** topMindsetters only: the built-in cards (by position) and where each one leads. */
  cardLinks?: { name: string; value: string }[];
};

type Errors = Record<string, string[]>;

const LABEL = 'text-[11px] font-bold tracking-[0.12em] text-muted-foreground uppercase';
const ICON_BUTTON =
  'inline-flex size-9 items-center justify-center rounded-lg text-muted-foreground ring-1 ring-white/10 transition-colors hover:bg-white/[0.06] hover:text-foreground disabled:pointer-events-none disabled:opacity-30 [&_svg]:size-4';

/**
 * The admin's editor for ONE home-page block (admin panel, 14.11.2026). Everything on the screen
 * is saved together by `saveHomeBlock`, which keeps only real edits: a text equal to the built-in
 * one, or a list identical to the built-in list, is not stored — so "Reset" is just clearing a
 * field. Leaving with unsaved edits asks first (the cabinet's shared unsaved-changes guard).
 */
export function HomeBlockEditor({
  block,
  fields,
  lists,
  videoUrl,
  people,
  cardLinks,
}: HomeBlockEditorProps) {
  const t = useTranslations('admin.home.editor');
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [errors, setErrors] = useState<Errors>({});

  const [texts, setTexts] = useState<Record<string, { en: string; es: string }>>(() =>
    Object.fromEntries(fields.map((field) => [field.path, field.value])),
  );
  const [listState, setListState] = useState<Record<string, HomeListItem[]>>(() =>
    Object.fromEntries(lists.map((list) => [list.def.path, list.items])),
  );
  const [video, setVideo] = useState(videoUrl ?? '');
  const [chosen, setChosen] = useState<MindsetterOption[]>(people ?? []);
  const [links, setLinks] = useState<string[]>(() => (cardLinks ?? []).map((card) => card.value));

  const snapshot = JSON.stringify([
    texts,
    listState,
    video,
    chosen.map((person) => person.id),
    links,
  ]);
  const [baseline, setBaseline] = useState(snapshot);
  useSectionDirtyGuard(snapshot !== baseline);

  const error = (key: string) => errors[key]?.[0];

  const onSave = () => {
    startTransition(async () => {
      setErrors({});
      const result = await saveHomeBlock({
        block,
        texts,
        lists: listState,
        ...(videoUrl !== undefined ? { videoUrl: video } : {}),
        ...(people !== undefined ? { mindsetterIds: chosen.map((person) => person.id) } : {}),
        ...(cardLinks !== undefined ? { cardLinks: links } : {}),
      });
      if (result.ok) {
        toast.success(t('saved'));
        setBaseline(snapshot);
        router.refresh();
      } else {
        setErrors(result.error.fieldErrors ?? {});
        toast.error(result.error.message || t('fixErrors'));
      }
    });
  };

  return (
    <div className="flex flex-col gap-6">
      {videoUrl !== undefined ? (
        <section className={cn(ADMIN_PANEL, 'flex flex-col gap-3 p-5 sm:p-6')}>
          <h2 className="text-base font-bold">{t('video')}</h2>
          <p className="text-sm text-muted-foreground">{t('videoHint')}</p>
          <input
            type="url"
            value={video}
            onChange={(event) => setVideo(event.target.value)}
            placeholder="https://youtu.be/…"
            className={cn(ADMIN_FIELD, error('videoUrl') && 'border-error')}
          />
          {error('videoUrl') ? <p className="text-xs text-error">{error('videoUrl')}</p> : null}
        </section>
      ) : null}

      {people !== undefined ? <PeoplePicker chosen={chosen} onChange={setChosen} /> : null}

      {cardLinks !== undefined ? (
        <section className={cn(ADMIN_PANEL, 'flex flex-col gap-3 p-5 sm:p-6')}>
          <h2 className="text-base font-bold">{t('cardLinks')}</h2>
          <p className="text-sm text-muted-foreground">{t('cardLinksHint')}</p>
          <div className="flex flex-col">
            {cardLinks.map((card, index) => (
              <label
                key={index}
                className="grid grid-cols-1 gap-2 border-t border-white/[0.06] py-3 sm:grid-cols-[220px_minmax(0,1fr)] sm:items-start"
              >
                <span className="pt-0 text-sm font-bold break-words text-foreground sm:pt-3">
                  #{index + 1} {card.name}
                </span>
                <span className="flex flex-col gap-1">
                  <input
                    type="text"
                    inputMode="url"
                    value={links[index] ?? ''}
                    maxLength={300}
                    onChange={(event) =>
                      setLinks((state) => {
                        const next = [...state];
                        next[index] = event.target.value;
                        return next;
                      })
                    }
                    placeholder={
                      index === 0 ? t('cardLinkFounderPlaceholder') : t('cardLinkPlaceholder')
                    }
                    className={cn(ADMIN_FIELD, error(`cardLinks.${index}`) && 'border-error')}
                  />
                  {error(`cardLinks.${index}`) ? (
                    <span className="text-xs text-error">{error(`cardLinks.${index}`)}</span>
                  ) : null}
                </span>
              </label>
            ))}
          </div>
        </section>
      ) : null}

      {lists.map((list) => (
        <ListEditor
          key={list.def.path}
          list={list}
          items={listState[list.def.path] ?? []}
          onChange={(items) => setListState((state) => ({ ...state, [list.def.path]: items }))}
          error={error}
        />
      ))}

      {fields.length > 0 ? (
        <section className={cn(ADMIN_PANEL, 'flex flex-col p-5 sm:p-6')}>
          <h2 className="text-base font-bold">{t('texts')}</h2>
          <p className="mt-1 mb-2 text-sm text-muted-foreground">{t('textsHint')}</p>
          {fields.map((field, index) => {
            const value = texts[field.path] ?? { en: '', es: '' };
            const changed = Boolean(value.en || value.es);
            const showGroup = field.group && field.group !== fields[index - 1]?.group;
            return (
              <div key={field.path}>
                {showGroup ? (
                  <h3 className={cn(LABEL, 'mt-6 mb-1 text-primary')}>{field.group}</h3>
                ) : null}
                <div className="grid grid-cols-1 gap-3 border-t border-white/[0.06] py-4 lg:grid-cols-[220px_minmax(0,1fr)_minmax(0,1fr)]">
                  <div className="flex flex-wrap items-start gap-2 lg:flex-col">
                    <span className="text-sm font-bold break-words text-foreground">
                      {field.label}
                    </span>
                    {changed ? (
                      <span className="flex items-center gap-2">
                        <StatusPill tone="info">{t('changed')}</StatusPill>
                        <button
                          type="button"
                          onClick={() =>
                            setTexts((state) => ({ ...state, [field.path]: { en: '', es: '' } }))
                          }
                          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                        >
                          <RotateCcw className="size-3" aria-hidden="true" />
                          {t('reset')}
                        </button>
                      </span>
                    ) : null}
                  </div>
                  {(['en', 'es'] as const).map((lang) => (
                    <TextBox
                      key={lang}
                      label={lang === 'en' ? t('english') : t('spanish')}
                      value={value[lang]}
                      placeholder={field[lang]}
                      long={field.long}
                      error={error(`texts.${field.path}.${lang}`)}
                      onChange={(next) =>
                        setTexts((state) => ({
                          ...state,
                          [field.path]: { ...(state[field.path] ?? value), [lang]: next },
                        }))
                      }
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </section>
      ) : null}

      <div
        className={cn(
          ADMIN_PANEL,
          'sticky bottom-4 z-10 flex items-center justify-between gap-4 p-4 shadow-[0_8px_30px_rgba(0,0,0,0.6)]',
        )}
      >
        <span className="text-sm text-muted-foreground">
          {Object.keys(errors).length ? (
            <span className="text-error">{t('fixErrors')}</span>
          ) : snapshot !== baseline ? (
            <StatusPill tone="warning">{t('changed')}</StatusPill>
          ) : null}
        </span>
        <Button
          type="button"
          size="sm"
          className="h-11 px-5 text-sm"
          onClick={onSave}
          disabled={isPending}
        >
          <Save aria-hidden="true" />
          {t('save')}
        </Button>
      </div>
    </div>
  );
}

function TextBox({
  label,
  value,
  placeholder,
  long,
  error,
  onChange,
}: {
  label: string;
  value: string;
  placeholder: string;
  long: boolean;
  error?: string;
  onChange: (value: string) => void;
}) {
  const className = cn(
    ADMIN_FIELD,
    long && 'h-auto min-h-[96px] resize-y py-2.5 leading-relaxed',
    error && 'border-error',
  );
  return (
    <label className="flex min-w-0 flex-col gap-1.5">
      <span className={LABEL}>{label}</span>
      {long ? (
        <textarea
          rows={4}
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={Boolean(error)}
          className={className}
        />
      ) : (
        <input
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={Boolean(error)}
          className={className}
        />
      )}
      {error ? <span className="text-xs text-error">{error}</span> : null}
    </label>
  );
}

function move<T>(items: T[], from: number, to: number): T[] {
  if (to < 0 || to >= items.length) return items;
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

function emptyItem(def: HomeListDef): HomeListItem {
  if (def.kind === 'strings') return { text: { en: '', es: '' } };
  const item: HomeListItem = {
    fields: Object.fromEntries((def.fields ?? []).map((field) => [field, { en: '', es: '' }])),
  };
  if (def.photos?.length) item.photo = def.photos[0];
  if (def.video) item.videoUrl = null;
  if (def.ambassador) {
    item.regions = [];
    item.countryCode = AMBASSADOR_COUNTRIES[0];
  }
  return item;
}

function ListEditor({
  list,
  items,
  onChange,
  error,
}: {
  list: ListProp;
  items: HomeListItem[];
  onChange: (items: HomeListItem[]) => void;
  error: (key: string) => string | undefined;
}) {
  const t = useTranslations('admin.home.editor');
  const tRegions = useTranslations('admin.home.regions');
  const locale = useLocale();
  const { def } = list;
  const countryNames = useMemo(() => new Intl.DisplayNames([locale], { type: 'region' }), [locale]);
  const update = (index: number, patch: Partial<HomeListItem>) =>
    onChange(items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  const setField = (index: number, field: string, lang: 'en' | 'es', value: string) => {
    const item = items[index]!;
    const current: Bilingual = item.fields?.[field] ?? {};
    update(index, { fields: { ...item.fields, [field]: { ...current, [lang]: value } } });
  };
  const at = (index: number) => `lists.${def.path}.${index}`;
  const differsFromBuiltIn = JSON.stringify(items) !== JSON.stringify(list.builtIn);

  return (
    <section className={cn(ADMIN_PANEL, 'flex flex-col gap-4 p-5 sm:p-6')}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="flex items-center gap-2 text-base font-bold">
            {list.title}
            <span className="rounded-full bg-white/[0.08] px-2.5 py-0.5 text-xs font-medium">
              {items.length}
            </span>
          </h2>
          <p className="text-sm text-muted-foreground">{t('listHint')}</p>
        </div>
        {differsFromBuiltIn ? (
          <button
            type="button"
            onClick={() => onChange(list.builtIn)}
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            {t('resetList')}
          </button>
        ) : null}
      </div>
      {error(`lists.${def.path}`) ? (
        <p className="text-xs text-error">{error(`lists.${def.path}`)}</p>
      ) : null}

      <ol className="flex flex-col gap-3">
        {items.map((item, index) => (
          <li
            key={index}
            className="flex flex-col gap-4 rounded-xl bg-white/[0.03] p-4 ring-1 ring-white/[0.06]"
          >
            <div className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-3">
                <span className="flex size-8 items-center justify-center rounded-lg bg-primary/[0.14] text-sm font-bold text-primary">
                  {index + 1}
                </span>
                {item.photo ? (
                  // eslint-disable-next-line @next/next/no-img-element -- local static asset
                  <img src={item.photo} alt="" className="size-10 rounded-lg object-cover" />
                ) : null}
              </span>
              <span className="flex gap-1.5">
                <button
                  type="button"
                  className={ICON_BUTTON}
                  aria-label={t('moveUp')}
                  disabled={index === 0}
                  onClick={() => onChange(move(items, index, index - 1))}
                >
                  <ArrowUp />
                </button>
                <button
                  type="button"
                  className={ICON_BUTTON}
                  aria-label={t('moveDown')}
                  disabled={index === items.length - 1}
                  onClick={() => onChange(move(items, index, index + 1))}
                >
                  <ArrowDown />
                </button>
                <button
                  type="button"
                  className={cn(ICON_BUTTON, 'hover:bg-error/10 hover:text-error')}
                  aria-label={t('remove')}
                  onClick={() => onChange(items.filter((_, i) => i !== index))}
                >
                  <Trash2 />
                </button>
              </span>
            </div>

            {def.kind === 'strings' ? (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {(['en', 'es'] as const).map((lang) => (
                  <TextBox
                    key={lang}
                    label={lang === 'en' ? t('english') : t('spanish')}
                    value={item.text?.[lang] ?? ''}
                    placeholder=""
                    long={false}
                    error={error(`${at(index)}.text.${lang}`)}
                    onChange={(value) => update(index, { text: { ...item.text, [lang]: value } })}
                  />
                ))}
              </div>
            ) : (
              (def.fields ?? []).map((field) => (
                <div key={field} className="flex flex-col gap-2">
                  <span className="text-sm font-bold capitalize">{field}</span>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {(['en', 'es'] as const).map((lang) => (
                      <TextBox
                        key={lang}
                        label={lang === 'en' ? t('english') : t('spanish')}
                        value={item.fields?.[field]?.[lang] ?? ''}
                        placeholder={lang === 'es' ? (item.fields?.[field]?.en ?? '') : ''}
                        long={def.longFields?.includes(field) ?? false}
                        error={error(`${at(index)}.${field}.${lang}`)}
                        onChange={(value) => setField(index, field, lang, value)}
                      />
                    ))}
                  </div>
                </div>
              ))
            )}

            {def.photos?.length ? (
              <div className="flex flex-col gap-2">
                <span className={LABEL}>{t('photo')}</span>
                <div className="flex flex-wrap gap-2">
                  {def.photos.map((photo) => (
                    <button
                      key={photo}
                      type="button"
                      onClick={() => update(index, { photo })}
                      aria-pressed={item.photo === photo}
                      className={cn(
                        'overflow-hidden rounded-lg ring-2 transition',
                        item.photo === photo
                          ? 'ring-primary'
                          : 'opacity-60 ring-transparent hover:opacity-100',
                      )}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element -- local static asset */}
                      <img src={photo} alt="" className="size-14 object-cover" />
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {def.video ? (
              <label className="flex flex-col gap-1.5">
                <span className={LABEL}>{t('videoLink')}</span>
                <input
                  type="url"
                  value={item.videoUrl ?? ''}
                  placeholder="https://youtu.be/…"
                  onChange={(event) => update(index, { videoUrl: event.target.value || null })}
                  className={cn(ADMIN_FIELD, error(`${at(index)}.videoUrl`) && 'border-error')}
                />
                <span className="text-xs text-muted-foreground">
                  {error(`${at(index)}.videoUrl`) ?? t('videoLinkHint')}
                </span>
              </label>
            ) : null}

            {def.ambassador ? (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_220px]">
                <fieldset className="flex flex-col gap-2">
                  <legend className={cn(LABEL, 'mb-2')}>{t('regions')}</legend>
                  <div className="flex flex-wrap gap-2">
                    {AMBASSADOR_REGIONS.map((region) => {
                      const on = item.regions?.includes(region) ?? false;
                      return (
                        <label
                          key={region}
                          className={cn(
                            'inline-flex cursor-pointer items-center gap-2 rounded-full px-3 py-1.5 text-sm ring-1 transition-colors',
                            on
                              ? 'bg-primary/[0.14] text-primary ring-primary/40'
                              : 'text-muted-foreground ring-white/15 hover:text-foreground',
                          )}
                        >
                          <input
                            type="checkbox"
                            className="sr-only"
                            checked={on}
                            onChange={() =>
                              update(index, {
                                regions: on
                                  ? (item.regions ?? []).filter((r) => r !== region)
                                  : [...(item.regions ?? []), region],
                              })
                            }
                          />
                          {tRegions(region)}
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
                <label className="flex flex-col gap-1.5">
                  <span className={LABEL}>{t('country')}</span>
                  <select
                    value={item.countryCode ?? ''}
                    onChange={(event) => update(index, { countryCode: event.target.value })}
                    className={ADMIN_FIELD}
                  >
                    {AMBASSADOR_COUNTRIES.map((code) => (
                      <option key={code} value={code}>
                        {countryNames.of(code.toUpperCase()) ?? code}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            ) : null}
          </li>
        ))}
      </ol>

      {items.length < def.max ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-11 w-fit px-5 text-sm"
          onClick={() => onChange([...items, emptyItem(def)])}
        >
          <Plus aria-hidden="true" />
          {t('add')}
        </Button>
      ) : null}
    </section>
  );
}

function PeoplePicker({
  chosen,
  onChange,
}: {
  chosen: MindsetterOption[];
  onChange: (people: MindsetterOption[]) => void;
}) {
  const t = useTranslations('admin.home.editor');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<MindsetterOption[]>([]);
  const [searched, setSearched] = useState(false);

  useEffect(() => {
    const q = query.trim();
    if (!q) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const result = await searchMindsetters({ q });
      if (cancelled) return;
      setResults(result.ok ? result.data : []);
      setSearched(true);
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const chosenIds = new Set(chosen.map((person) => person.id));
  const showResults = query.trim().length > 0;

  return (
    <section className={cn(ADMIN_PANEL, 'flex flex-col gap-4 p-5 sm:p-6')}>
      <div className="flex flex-col gap-1">
        <h2 className="flex items-center gap-2 text-base font-bold">
          {t('people')}
          <span className="rounded-full bg-white/[0.08] px-2.5 py-0.5 text-xs font-medium">
            {chosen.length}
          </span>
        </h2>
        <p className="text-sm text-muted-foreground">{t('peopleHint')}</p>
      </div>

      {chosen.length === 0 ? (
        <p className="rounded-xl bg-white/[0.03] p-4 text-sm text-muted-foreground">
          {t('noPeople')}
        </p>
      ) : (
        <ol className="flex flex-col gap-2">
          {chosen.map((person, index) => (
            <li
              key={person.id}
              className="flex items-center justify-between gap-3 rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/[0.06]"
            >
              <span className="flex min-w-0 items-center gap-3">
                <span className="w-5 text-center text-sm font-bold text-primary">{index + 1}</span>
                <AccountAvatar
                  avatarUrl={person.avatarUrl}
                  displayName={person.name}
                  className="size-9 shrink-0"
                />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-sm font-bold">{person.name}</span>
                  <span className="truncate text-xs text-muted-foreground">@{person.username}</span>
                </span>
                {!person.isPublic ? (
                  <StatusPill tone="warning">{t('hiddenPage')}</StatusPill>
                ) : null}
              </span>
              <span className="flex shrink-0 gap-1.5">
                <button
                  type="button"
                  className={ICON_BUTTON}
                  aria-label={t('moveUp')}
                  disabled={index === 0}
                  onClick={() => onChange(move(chosen, index, index - 1))}
                >
                  <ArrowUp />
                </button>
                <button
                  type="button"
                  className={ICON_BUTTON}
                  aria-label={t('moveDown')}
                  disabled={index === chosen.length - 1}
                  onClick={() => onChange(move(chosen, index, index + 1))}
                >
                  <ArrowDown />
                </button>
                <button
                  type="button"
                  className={cn(ICON_BUTTON, 'hover:bg-error/10 hover:text-error')}
                  aria-label={t('remove')}
                  onClick={() => onChange(chosen.filter((p) => p.id !== person.id))}
                >
                  <Trash2 />
                </button>
              </span>
            </li>
          ))}
        </ol>
      )}

      <label className="relative">
        <span className="sr-only">{t('search')}</span>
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
          placeholder={t('search')}
          className={cn(ADMIN_FIELD, 'pl-9')}
        />
      </label>
      {showResults && searched ? (
        results.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('noResults')}</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {results.map((person) => (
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
                    {!person.isPublic ? (
                      <StatusPill tone="warning">{t('hiddenPage')}</StatusPill>
                    ) : null}
                  </span>
                  <Plus className="size-4 shrink-0 text-primary" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </section>
  );
}
