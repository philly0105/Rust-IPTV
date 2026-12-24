/**
 * The top of Home: the one thing they most likely want, filling the window, and a row of small stills with
 * the other candidates (picks.ts). It changes when they press one, never by itself. While what it is
 * about plays, the moving picture is the picture.
 */

import { Ellipsis, Heart, Info, RotateCcw, Star } from 'lucide-react';
import { useContext, useId, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { useRpcQuery } from '@/api/query';
import type { Channel, SeriesItem, Source, VodItem } from '@/api/types';
import { ChannelLogo } from '@/features/live/components/ChannelLogo';
import { useProgramDescription } from '@/features/live/guide/programDescription';
import { useDisplayPrefs } from '@/features/live/hooks/useDisplayPrefs';
import { canCatchUp, formatRange, formatTimeRange, isValidProgram, minutesLeft as programmeMinutes, MINUTE, ms } from '@/features/live/lib/epgTime';
import { MyListButton } from '@/features/mylist/components/MyListButton';
import { usePrefetchIntent } from '@/features/vod/hooks/prefetch';
import { useFormatRuntime } from '@/features/vod/hooks/useFormatRuntime';
import { useStartTitle, useTitleAtHand } from '@/features/vod/hooks/useStartTitle';
import { episodeCode, formatRating } from '@/features/vod/lib/format';
import { displayChannelName, plainChannelName } from '@/lib/channelName';
import { channelQuality } from '@/lib/channelQuality';
import { listSeparator } from '@/lib/intl';
import { timeLeftText } from '@/lib/timeLeft';
import { Billing, Button, Facts, IconButton, LiveFact, Skeleton, WideArt, buttonClass, cn, errorDescription, useScaledPx, useToast, useTooltip } from '@/ui';

import { HERO_MAIN } from '../arrowFlow';
import { Hero, HeroActions, HeroPlay, HeroText, type HeroArt, type HeroProps } from '../Hero';
import { Shot } from '../Ident';
import { swallowDoubleClick } from '../playFromShell';
import { useIsPlaying } from '../playing';
import { buttonMenuAnchor, CardMenuContext, ChannelMenuContext, itemPath, joinList, PosterMenuContext, usePrefetchTarget, type CardMenuItem } from './cards';
import { useKeepFocus } from './keepFocus';
import type { PlayFn } from './play';
import { pickOnShow, type HomePick, type LivePick, type TitlePick } from './picks';
import { minutesLeft } from './progress';
import { useInCatalog } from './useInCatalog';

const DETAILS_STALE = 10 * 60_000;

export interface HomeHeroProps {
  picks: readonly HomePick[];
  chosen: string | null;
  onChoose(key: string): void;
  /** Nothing to offer yet, but something may come: the placeholder. */
  loading: boolean;
  /** More picks may come: their place is kept, so that the words do not move up for them. */
  more: boolean;
  sourceById: ReadonlyMap<string, Source>;
  /** Keys of the favorite channels, or undefined while they are not known. */
  favorites: ReadonlySet<string> | undefined;
  play: PlayFn;
  /** The menu of a half-watched title: details, mark watched, remove. */
  menuFor(pick: TitlePick): CardMenuItem[] | undefined;
}

/** The button that opens a pick's menu, the last one of the hero. */
function MoreButton({ name, onOpen }: { name: string; onOpen(pos: { x: number; y: number }): void }) {
  const { t } = useTranslation('shell');
  return (
    <IconButton
      variant="secondary"
      size="lg"
      label={t('moreActionsFor', { title: name })}
      tooltip={t('common:moreActions')}
      icon={<Ellipsis aria-hidden size={20} />}
      aria-haspopup="menu"
      onClick={(e) => onOpen(buttonMenuAnchor(e.currentTarget))}
      data-testid="home-hero-more"
    />
  );
}

/** "HD", "Full HD" and "4K" from the channel's name; nothing for plain SD. */
function useQuality(name: string): string | undefined {
  const { t } = useTranslation('live');
  const q = channelQuality(name);
  return q === 'uhd' ? t('qualityShortUhd') : q === 'fhd' ? t('qualityShortFhd') : q === 'hd' ? t('qualityShortHd') : undefined;
}

function Description({ pick }: { pick: LivePick & { programme: NonNullable<LivePick['programme']> } }) {
  const { epgOffsetMinutes } = useDisplayPrefs();
  const { description } = useProgramDescription(pick.ref, pick.programme, epgOffsetMinutes * MINUTE);
  return description ? <HeroText>{description}</HeroText> : null;
}

/** What is on a channel, billed like a film. */
function LiveWords({ pick, source, favorite, play }: { pick: LivePick; source: Source | undefined; favorite: boolean | undefined; play: PlayFn }) {
  const { t, i18n } = useTranslation('live');
  const { toast } = useToast();
  const { stripCountryPrefix: strip } = useDisplayPrefs();
  const openMenu = useContext(ChannelMenuContext);
  // The row of a favorite is a snapshot: its number and its archive come from the catalog.
  const row = useRpcQuery('catalog.item', { ref: pick.ref }, { staleTime: DETAILS_STALE }).data;
  const channel = row && 'name' in row ? (row as Channel) : pick.channel;
  const [saving, setSaving] = useState(false);
  const { programme, archive } = pick;
  const radio = pick.ref.contentType === 'radio';
  const name = plainChannelName(pick.name, strip);
  const timed = programme && isValidProgram(programme) ? programme : undefined;
  const now = Date.now();
  const quality = useQuality(pick.name);
  const playing = useIsPlaying(pick.ref, !archive);
  const watch = () => play({ ref: pick.ref, title: pick.name, posterUrl: channel.logoUrl });
  const restart = () => {
    if (!timed || !source) return;
    swallowDoubleClick();
    void import('@/features/live/lib/playback')
      .then((m) => m.playCatchup(channel, source.kind, timed, Date.now(), displayChannelName(pick.name, strip), 0))
      .catch((err: unknown) => toast({ title: t('catchupFailed'), description: errorDescription(err), variant: 'error' }));
  };
  const toggle = () => {
    if (saving || favorite === undefined) return;
    setSaving(true);
    const snapshot = { title: channel.name, contentType: pick.ref.contentType, ...(channel.categoryName ? { subtitle: channel.categoryName } : {}), ...(channel.logoUrl ? { posterUrl: channel.logoUrl } : {}) };
    // On the press: Home's first render does without it (menuChunk.test.ts).
    void import('@/features/library/lib/favoriteToggle')
      .then((m) => m.toggleFavoriteWithUndo(pick.ref, snapshot, name, favorite))
      .catch((err: unknown) => toast({ title: t(favorite ? 'favoriteRemoveFailed' : 'favoriteAddFailed'), description: errorDescription(err), variant: 'error' }))
      .finally(() => setSaving(false));
  };
  return (
    <>
      <Billing as="h2" text={(archive ?? programme)?.title || name} />
      {programme ? <Description pick={{ ...pick, programme }} /> : !radio && !archive && <HeroText>{t('player:zapNoGuide')}</HeroText>}
      <Facts
        items={[
          archive ? (
            <span key="archive" className="text-fg">
              {t('archiveTitle')}
            </span>
          ) : (
            <LiveFact key="live" />
          ),
          programme || archive ? (
            <b key="channel" dir="auto">
              {name}
            </b>
          ) : (
            channel.number !== undefined && t('channelNumberHit', { number: channel.number })
          ),
          archive?.end && formatTimeRange(ms(archive.start), ms(archive.end), i18n.language),
          timed && formatRange(timed, i18n.language),
          timed && timeLeftText(programmeMinutes(timed, now), t, i18n.language),
          !programme && !archive && channel.categoryName && (
            <span key="group" dir="auto">
              {channel.categoryName}
            </span>
          ),
          quality,
        ]}
      />
      <HeroActions>
        <HeroPlay playing={playing} disabled={!source} onPlay={watch} data-testid="home-hero-play">
          {radio ? t('play') : t('watchLive')}
        </HeroPlay>
        {archive && playing && (
          <Button size="lg" icon={<span aria-hidden className="size-2.25 rounded-full bg-live-dot" />} disabled={!source} onClick={watch} data-testid="home-hero-live">
            {t('backToLive')}
          </Button>
        )}
        {timed && canCatchUp(timed, channel, source?.kind, now) && (
          <Button size="lg" icon={<RotateCcw aria-hidden size={18} />} onClick={restart} data-testid="home-hero-restart">
            {t('startOver')}
          </Button>
        )}
        <Button size="lg" icon={<Heart aria-hidden size={18} className={cn(favorite && 'fill-current')} />} aria-pressed={favorite} aria-disabled={favorite === undefined || undefined} onClick={toggle} data-testid="home-hero-favorite">
          {t('favorite')}
        </Button>
        {openMenu && <MoreButton name={name} onOpen={(pos) => openMenu({ pos, channel, onPlay: watch, nowTitle: programme?.title })} />}
      </HeroActions>
    </>
  );
}

/**
 * What the app holds about a title, without asking the provider: its row, and its page's details when
 * something asked for them. Empty for a channel.
 */
function useTitleFacts(pick: HomePick, source: Source | undefined) {
  const of = pick.kind === 'title' ? pick : undefined;
  // A new arrival brings its row with it, and a portal's title has none.
  const asks = !of?.item && source?.kind !== 'stalker';
  const row = useRpcQuery('catalog.item', { ref: pick.ref }, { enabled: asks, staleTime: DETAILS_STALE });
  const { model, seasonCount, start } = useTitleAtHand(pick.ref, source?.kind);
  const known = of?.item ?? (row.data && 'title' in row.data ? (row.data as VodItem | SeriesItem) : undefined);
  return {
    pending: asks && row.isPending,
    title: (known && (known.titleBase || known.title)) || pick.name,
    wide: known?.backdropUrl ?? model?.backdropUrl,
    poster: of?.posterUrl ?? known?.posterUrl ?? model?.posterUrl,
    plot: known?.plot ?? model?.plot,
    year: known?.year ?? model?.year ?? of?.year,
    rating: known?.rating ?? model?.rating,
    genres: known?.genres?.length ? known.genres : model?.genres,
    seconds: (known as VodItem | undefined)?.durationSeconds ?? model?.durationSeconds ?? (pick.ref.contentType === 'movie' ? of?.position?.durationSeconds : undefined),
    categoryId: known?.categoryId,
    seasonCount,
    start,
  };
}

type TitleFacts = ReturnType<typeof useTitleFacts>;

function TitleWords({ pick, facts, source, play, menuFor }: { pick: TitlePick; facts: TitleFacts; source: Source | undefined; play: PlayFn; menuFor: HomeHeroProps['menuFor'] }) {
  const { t, i18n } = useTranslation('vod');
  const start = useStartTitle();
  const runtime = useFormatRuntime();
  const openCard = useContext(CardMenuContext);
  const openPoster = useContext(PosterMenuContext);
  const intent = usePrefetchIntent(usePrefetchTarget(pick.ref, facts.poster, facts.wide));
  const playing = useIsPlaying(pick.ref);
  const { ref, position } = pick;
  const title = facts.title || t('shell:untitled');
  const series = ref.contentType === 'series';
  const left = position && minutesLeft(position);
  const target = source && {
    ref,
    sourceKind: source.kind,
    title,
    ...(facts.poster ? { posterUrl: facts.poster } : {}),
    ...(facts.categoryId ? { categoryId: facts.categoryId } : {}),
  };
  const go = () => {
    if (position) play({ ref, episodeId: position.episodeId, title, subtitle: position.snapshot?.subtitle, posterUrl: facts.poster });
    else if (target) void start(target);
  };
  const next = facts.start;
  const code = !position && next?.season !== undefined && next.episode !== undefined ? episodeCode(next.season, next.episode) : undefined;
  const label = position || next?.resume
    ? [t('resume'), left !== undefined && timeLeftText(left, t, i18n.language)].filter(Boolean).join(' · ')
    : [t('play'), code].filter(Boolean).join(' ');
  const rating = formatRating(facts.rating, i18n.language);
  const episode = series ? position?.snapshot?.subtitle : undefined;
  const menu = position && menuFor(pick);
  const openMenu = menu && openCard
    ? (pos: { x: number; y: number }) => openCard({ pos, label: title, items: menu, header: { title, ...(episode ? { subtitle: episode } : {}) } })
    : openPoster
      ? (pos: { x: number; y: number }) =>
          openPoster({ pos, sourceKind: source?.kind, item: { ref, name: title, ...(facts.year ? { year: facts.year } : {}), ...(facts.poster ? { posterUrl: facts.poster } : {}) } })
      : undefined;
  return (
    <>
      <Billing as="h2" text={title} />
      {(episode || facts.plot) && (
        <HeroText>
          {episode && (
            <b dir="auto" className="font-semibold text-white">
              {episode}
            </b>
          )}
          {episode && facts.plot ? ' ' : null}
          {facts.plot}
        </HeroText>
      )}
      <Facts
        items={[
          facts.year,
          series ? facts.seasonCount > 0 && t('seasonCount', { count: facts.seasonCount }) : runtime(facts.seconds),
          rating && (
            <span key="rating" className="inline-flex items-center gap-1.5">
              <Star aria-hidden size={14} className="fill-current" />
              {rating}
              <span className="sr-only">{t('ratingOutOfTen')}</span>
            </span>
          ),
          !!facts.genres?.length && (
            <span key="genres" dir="auto">
              {facts.genres.slice(0, 2).join(listSeparator(i18n.language))}
            </span>
          ),
        ]}
      />
      <HeroActions>
        <HeroPlay playing={playing} disabled={!source} onPlay={go} data-testid="home-hero-play">
          {label}
        </HeroPlay>
        {position && target && !playing ? (
          <Button size="lg" icon={<RotateCcw aria-hidden size={18} />} onClick={() => void start(target, { fromStart: true })} data-testid="home-hero-restart">
            {t('startOver')}
          </Button>
        ) : (
          <MyListButton
            variant="button"
            size="lg"
            itemRef={ref}
            snapshot={{ title, contentType: ref.contentType, ...(facts.poster ? { posterUrl: facts.poster } : {}), ...(facts.year ? { subtitle: String(facts.year) } : {}) }}
          />
        )}
        <Link to={itemPath(ref)} className={buttonClass('ghost', 'lg')} {...intent} data-testid="home-hero-details">
          <Info aria-hidden size={18} />
          {t('shell:details')}
        </Link>
        {openMenu && <MoreButton name={title} onOpen={openMenu} />}
      </HeroActions>
    </>
  );
}

/** The words for a screen reader and the name tag of a still: "World Desk, Live, Meridian News". */
function useStillName(pick: HomePick): string {
  const { t, i18n } = useTranslation('shell');
  const { stripCountryPrefix: strip } = useDisplayPrefs();
  if (pick.kind === 'title') return pick.name || t('untitled');
  const { archive, programme } = pick;
  return joinList([(archive ?? programme)?.title, t(archive ? 'live:archiveTitle' : 'common:live'), plainChannelName(pick.name, strip)], i18n.language);
}

const STILL_WIDTH = 86;

function Still({ pick, on, id, panel, onChoose }: { pick: HomePick; on: boolean; id: string; panel: string; onChoose(): void }) {
  const name = useStillName(pick);
  const width = useScaledPx(STILL_WIDTH, true);
  const { triggerProps, tooltip } = useTooltip({ content: name, describe: false });
  const listed = useInCatalog(pick.ref);
  // Read ahead, so the picture and the words are there when it is pressed. A new arrival has its row already.
  const row = useRpcQuery('catalog.item', { ref: pick.ref }, { enabled: listed && !(pick.kind === 'title' && pick.item), staleTime: DETAILS_STALE }).data;
  const known = pick.kind === 'title' ? (pick.item ?? (row as VodItem | SeriesItem | undefined)) : undefined;
  return (
    <>
      <button
        type="button"
        role="tab"
        id={id}
        aria-selected={on}
        aria-controls={panel}
        aria-label={name}
        tabIndex={on ? 0 : -1}
        {...triggerProps}
        onClick={onChoose}
        data-pick={pick.key}
        className={cn(
          'relative aspect-video w-23 shrink-0 rounded-[0.6875rem] max-sm:w-auto max-sm:min-w-0 max-sm:flex-1',
          // On a phone it is about 28 px high: a finger gets an invisible band above and below it.
          "max-sm:before:absolute max-sm:before:inset-x-0 max-sm:before:-inset-y-2.5 max-sm:before:content-['']",
          "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:shadow-[0_0_0_0.0625rem_rgb(255_255_255/0.2)] after:content-[''] motion-safe:after:transition-shadow",
          'hover:after:shadow-[0_0_0_0.125rem_rgb(255_255_255/0.7)] aria-selected:after:shadow-[0_0_0_0.1875rem_#fff]',
          'motion-safe:transition-[scale] motion-safe:active:scale-95',
        )}
      >
        <span className="absolute inset-0 overflow-hidden rounded-[inherit]">
          {pick.kind === 'title' ? (
            <WideArt title={pick.name} wide={known?.backdropUrl} poster={pick.posterUrl ?? known?.posterUrl} posterAt="fill" sourceId={pick.ref.sourceId} width={width} />
          ) : (
            <>
              <Shot still={pick.programme?.icon} name={pick.name} logo={pick.channel.logoUrl} number={pick.channel.number} sourceId={pick.ref.sourceId} width={width} className="absolute inset-0 rounded-none" />
              {/* A programme's picture could be any channel's. On a phone the still is too small for both. */}
              {pick.programme?.icon && pick.channel.logoUrl && (
                <span className="absolute inset-0 bg-linear-to-b from-transparent from-20% to-black/66 max-sm:hidden">
                  <ChannelLogo src={pick.channel.logoUrl} name={pick.name} size={20} sourceId={pick.ref.sourceId} className="absolute start-1.5 bottom-1.5" />
                </span>
              )}
            </>
          )}
        </span>
      </button>
      {tooltip}
    </>
  );
}

/** The place of the row of stills, while it is not known yet whether there are any. */
function StillsSkeleton() {
  return (
    <div aria-hidden className="flex h-13 items-center gap-4 max-sm:h-7" data-testid="home-picks-skeleton">
      <Skeleton className="h-3.5 w-19 shrink-0 opacity-70 max-sm:hidden" />
      <Skeleton className="aspect-video h-full rounded-[0.6875rem]" />
      <Skeleton className="aspect-video h-full rounded-[0.6875rem] opacity-70" />
    </div>
  );
}

/** "More to watch now": one still each, of which the chosen one fills the window. */
function Stills({ picks, current, panel, tabId, onChoose }: { picks: readonly HomePick[]; current: string; panel: string; tabId(index: number): string; onChoose(key: string): void }) {
  const { t } = useTranslation('shell');
  const list = useRef<HTMLDivElement>(null);
  const labelId = useId();
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = picks.findIndex((p) => p.key === current);
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    const step = e.key === 'ArrowRight' ? (rtl ? -1 : 1) : e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? picks.length - 1 : step ? at + step : -1;
    const next = picks[to];
    if (!next) return;
    e.preventDefault();
    onChoose(next.key);
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus({ preventScroll: true });
  };
  return (
    <div className="flex min-w-0 items-center gap-4">
      <span id={labelId} className="w-19 shrink-0 text-body-sm leading-[1.3] font-medium text-fg-muted max-sm:sr-only">
        {t('moreToWatch')}
      </span>
      <div ref={list} role="tablist" aria-labelledby={labelId} onKeyDown={onKeyDown} className="flex min-w-0 gap-2.5 max-sm:flex-1" data-testid="home-picks">
        {picks.map((p, i) => (
          <Still key={p.key} pick={p} on={p.key === current} id={tabId(i)} panel={panel} onChoose={() => onChoose(p.key)} />
        ))}
      </div>
    </div>
  );
}

/**
 * The pick on show. A film and a channel share this one component, so the picture dissolves from one
 * into the other and the stills stay where they are, with the focus on the one just chosen.
 */
function Chosen({ pick, picks, more, onChoose, sourceById, favorites, play, menuFor, ...rest }: Omit<HomeHeroProps, 'chosen' | 'loading'> & { pick: HomePick; ref: Ref<HTMLElement> } & Pick<HeroProps, 'onFocus' | 'onBlur'>) {
  const id = useId();
  const playing = useIsPlaying(pick.ref, pick.kind === 'live' && !pick.archive);
  const source = sourceById.get(pick.ref.sourceId);
  const facts = useTitleFacts(pick, source);
  const { key, ref } = pick;
  const art: HeroArt =
    pick.kind === 'live'
      ? { id: key, name: pick.name, wide: pick.programme?.icon, logo: pick.channel.logoUrl, number: pick.channel.number, sourceId: ref.sourceId, live: ref.contentType === 'live' }
      : { id: key, name: facts.title, wide: facts.wide, poster: facts.poster, sourceId: ref.sourceId, pending: facts.pending };
  // By place: an item's own id may hold a space, which an id in the page must not.
  const tabId = (index: number) => `${id}-${index}`;
  const panel = `${id}-panel`;
  const several = picks.length > 1;
  return (
    <Hero
      size="home"
      art={art}
      playing={playing}
      words={several ? { id: panel, role: 'tabpanel', 'aria-labelledby': tabId(picks.indexOf(pick)) } : undefined}
      below={several ? <Stills picks={picks} current={key} panel={panel} tabId={tabId} onChoose={onChoose} /> : more && <StillsSkeleton />}
      data-testid="home-hero"
      // The first row starts right under the picture's foot.
      className="-mb-8"
      {...rest}
    >
      {pick.kind === 'live' ? (
        <LiveWords pick={pick} source={source} favorite={favorites && favorites.has(key)} play={play} />
      ) : (
        <TitleWords pick={pick} facts={facts} source={source} play={play} menuFor={menuFor} />
      )}
    </Hero>
  );
}

export function HomeHero({ chosen, loading, ...props }: HomeHeroProps) {
  const section = useRef<HTMLElement>(null);
  // The words come anew with another pick, and a still goes with its own: the focus stays in the picture.
  const keepFocus = useKeepFocus((lost) => {
    const at = section.current;
    return (lost.matches('[role="tab"]') && at?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')) || at?.querySelector<HTMLElement>(HERO_MAIN);
  });
  const pick = pickOnShow(props.picks, chosen);
  if (!pick) return loading ? <HomeHeroSkeleton /> : null;
  return <Chosen {...props} pick={pick} ref={section} {...keepFocus} />;
}

/** The hero's place while Home does not know yet what goes there. */
export function HomeHeroSkeleton() {
  return (
    <Hero size="home" art={null} aria-hidden data-testid="hero-skeleton" className="-mb-8">
      <Skeleton className="h-13 w-[min(24rem,70vw)] rounded-lg" />
      <Skeleton className="h-4 w-[min(17rem,55vw)]" />
      <span className="mt-2 flex gap-2.5">
        <Skeleton className="h-13 w-38 rounded-control" />
        <Skeleton className="h-13 w-32 rounded-control" />
      </span>
    </Hero>
  );
}
