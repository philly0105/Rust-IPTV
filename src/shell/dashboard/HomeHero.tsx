/**
 * The top of Home: the one thing they most likely want, filling the window, and a row of small stills with
 * the other candidates (picks.ts). It changes when they press one, never by itself. While what it is
 * about plays, the moving picture is the picture.
 */

import { Ellipsis, Heart, Info, Play, RotateCcw, Star } from 'lucide-react';
import { useContext, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { useRpcQuery } from '@/api/query';
import type { Channel, SeriesItem, Source, VodItem } from '@/api/types';
import { ChannelLogo } from '@/features/live/components/ChannelLogo';
import { useProgramDescription } from '@/features/live/guide/programDescription';
import { useDisplayPrefs } from '@/features/live/hooks/useDisplayPrefs';
import { canCatchUp, formatRange, isValidProgram, minutesLeft as programmeMinutes, MINUTE } from '@/features/live/lib/epgTime';
import { toggleFavoriteWithUndo } from '@/features/library/lib/favoriteToggle';
import { MyListButton, canSave } from '@/features/mylist';
import { usePrefetchIntent } from '@/features/vod/hooks/prefetch';
import { useFormatRuntime } from '@/features/vod/hooks/useFormatRuntime';
import { useStartTitle, useTitleAtHand } from '@/features/vod/hooks/useStartTitle';
import { episodeCode, formatRating } from '@/features/vod/lib/format';
import { displayChannelName, plainChannelName } from '@/lib/channelName';
import { channelQuality } from '@/lib/channelQuality';
import { timeLeftText } from '@/lib/timeLeft';
import { Billing, Button, Facts, IconButton, LiveFact, Skeleton, WideArt, buttonClass, cn, errorDescription, useScaledPx, useToast, useTooltip } from '@/ui';

import { Hero, HeroActions, HeroText, type HeroArt } from '../Hero';
import { Shot } from '../Ident';
import { useIsPlaying } from '../playing';
import { buttonMenuAnchor, CardMenuContext, ChannelMenuContext, itemPath, joinList, PosterMenuContext, usePrefetchTarget, type CardMenuItem } from './cards';
import type { PlayFn } from './play';
import { pickOnShow, type HomePick, type LivePick, type TitlePick } from './picks';
import { minutesLeft } from './progress';

const DETAILS_STALE = 10 * 60_000;

export interface HomeHeroProps {
  picks: readonly HomePick[];
  chosen: string | null;
  onChoose(key: string): void;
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
  const { programme } = pick;
  const radio = pick.ref.contentType === 'radio';
  const name = plainChannelName(pick.name, strip);
  const timed = programme && isValidProgram(programme) ? programme : undefined;
  const now = Date.now();
  const quality = useQuality(pick.name);
  const watch = () => play({ ref: pick.ref, title: pick.name, posterUrl: channel.logoUrl });
  const restart = () => {
    if (!timed || !source) return;
    void import('@/features/live/lib/playback')
      .then((m) => m.playCatchup(channel, source.kind, timed, Date.now(), displayChannelName(pick.name, strip)))
      .catch((err: unknown) => toast({ title: t('catchupFailed'), description: errorDescription(err), variant: 'error' }));
  };
  const toggle = () => {
    if (saving || favorite === undefined) return;
    setSaving(true);
    void toggleFavoriteWithUndo(
      pick.ref,
      { title: channel.name, contentType: pick.ref.contentType, ...(channel.categoryName ? { subtitle: channel.categoryName } : {}), ...(channel.logoUrl ? { posterUrl: channel.logoUrl } : {}) },
      name,
      favorite,
    ).finally(() => setSaving(false));
  };
  return (
    <>
      <Billing as="h2" text={programme?.title || name} />
      {programme ? <Description pick={{ ...pick, programme }} /> : !radio && <HeroText>{t('player:zapNoGuide')}</HeroText>}
      <Facts
        items={[
          <LiveFact key="live" />,
          programme ? (
            <b key="channel" dir="auto">
              {name}
            </b>
          ) : (
            channel.number !== undefined && t('channelNumberHit', { number: channel.number })
          ),
          timed && formatRange(timed, i18n.language),
          timed && timeLeftText(programmeMinutes(timed, now), t, i18n.language),
          !programme && channel.categoryName && (
            <span key="group" dir="auto">
              {channel.categoryName}
            </span>
          ),
          quality,
        ]}
      />
      <HeroActions>
        <Button variant="primary" size="lg" icon={<Play aria-hidden size={18} className="fill-current" />} disabled={!source} onClick={watch} data-testid="home-hero-play">
          {radio ? t('play') : t('watchLive')}
        </Button>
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

/** What the app holds about a title, without asking the provider: its row, and its page's details when something asked for them. */
function useTitleFacts(pick: TitlePick, source: Source | undefined) {
  const row = useRpcQuery('catalog.item', { ref: pick.ref }, { staleTime: DETAILS_STALE });
  const { model, seasonCount, start } = useTitleAtHand(pick.ref, source?.kind);
  const known = pick.item ?? (row.data && 'title' in row.data ? (row.data as VodItem | SeriesItem) : undefined);
  return {
    pending: row.isPending && !pick.item?.backdropUrl,
    title: (known && (known.titleBase || known.title)) || pick.name,
    wide: known?.backdropUrl ?? model?.backdropUrl,
    poster: pick.posterUrl ?? known?.posterUrl ?? model?.posterUrl,
    plot: known?.plot ?? model?.plot,
    year: known?.year ?? model?.year ?? pick.year,
    rating: known?.rating ?? model?.rating,
    genres: known?.genres?.length ? known.genres : model?.genres,
    seconds: (known as VodItem | undefined)?.durationSeconds ?? model?.durationSeconds ?? (pick.ref.contentType === 'movie' ? pick.position?.durationSeconds : undefined),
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
            </span>
          ),
          ...(facts.genres ?? []).slice(0, 2),
        ]}
      />
      <HeroActions>
        <Button variant="primary" size="lg" icon={<Play aria-hidden size={18} className="fill-current" />} disabled={!source} onClick={go} data-testid="home-hero-play">
          {label}
        </Button>
        {position && target ? (
          <Button size="lg" icon={<RotateCcw aria-hidden size={18} />} onClick={() => void start(target, { fromStart: true })} data-testid="home-hero-restart">
            {t('startOver')}
          </Button>
        ) : (
          canSave(ref) && (
            <MyListButton
              variant="button"
              size="lg"
              itemRef={ref}
              snapshot={{ title, contentType: ref.contentType, ...(facts.poster ? { posterUrl: facts.poster } : {}), ...(facts.year ? { subtitle: String(facts.year) } : {}) }}
            />
          )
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
  return joinList([pick.programme?.title, t('common:live'), plainChannelName(pick.name, strip)], i18n.language);
}

const STILL_WIDTH = 86;

function Still({ pick, on, id, panel, onChoose }: { pick: HomePick; on: boolean; id: string; panel: string; onChoose(): void }) {
  const name = useStillName(pick);
  const width = useScaledPx(STILL_WIDTH, true);
  const { triggerProps, tooltip } = useTooltip({ content: name, describe: false });
  const isTitle = pick.kind === 'title';
  // Read ahead, so the picture and the words are there when it is pressed.
  const row = useRpcQuery('catalog.item', { ref: pick.ref }, { staleTime: DETAILS_STALE }).data;
  const known = isTitle ? (row as VodItem | SeriesItem | undefined) : undefined;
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
          "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:shadow-[0_0_0_0.0625rem_rgb(255_255_255/0.2)] after:content-[''] motion-safe:after:transition-shadow",
          'hover:after:shadow-[0_0_0_0.125rem_rgb(255_255_255/0.7)] aria-selected:after:shadow-[0_0_0_0.1875rem_#fff]',
          'motion-safe:transition-[scale] motion-safe:active:scale-95',
        )}
      >
        <span className="absolute inset-0 overflow-hidden rounded-[inherit]">
          {pick.kind === 'title' ? (
            <WideArt title={pick.name} wide={pick.item?.backdropUrl ?? known?.backdropUrl} poster={pick.posterUrl ?? known?.posterUrl} sourceId={pick.ref.sourceId} width={width} />
          ) : (
            <>
              <Shot still={pick.programme?.icon} name={pick.name} logo={pick.channel.logoUrl} number={pick.channel.number} sourceId={pick.ref.sourceId} width={width} className="absolute inset-0 rounded-none" />
              {/* A programme's picture could be any channel's. */}
              {pick.programme?.icon && pick.channel.logoUrl && (
                <span className="absolute inset-0 bg-linear-to-b from-transparent from-20% to-black/66">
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

/** "More to watch now": one still each, of which the chosen one fills the window. */
function Stills({ picks, current, panel, tabId, onChoose }: { picks: readonly HomePick[]; current: string; panel: string; tabId(key: string): string; onChoose(key: string): void }) {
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
        {picks.map((p) => (
          <Still key={p.key} pick={p} on={p.key === current} id={tabId(p.key)} panel={panel} onChoose={() => onChoose(p.key)} />
        ))}
      </div>
    </div>
  );
}

type KindProps<T extends HomePick> = HomeHeroProps & { pick: T };

function Frame({ pick, art, picks, onChoose, children }: Pick<HomeHeroProps, 'picks' | 'onChoose'> & { pick: HomePick; art: HeroArt; children: ReactNode }) {
  const id = useId();
  const playing = useIsPlaying(pick.ref);
  const tabId = (key: string) => `${id}-${key}`;
  const panel = `${id}-panel`;
  return (
    <Hero
      size="home"
      art={art}
      playing={playing}
      words={picks.length > 1 ? { id: panel, role: 'tabpanel', 'aria-labelledby': tabId(pick.key) } : undefined}
      below={picks.length > 1 && <Stills picks={picks} current={pick.key} panel={panel} tabId={tabId} onChoose={onChoose} />}
      data-testid="home-hero"
      // The first row starts right under the picture's foot.
      className="-mb-8"
    >
      {children}
    </Hero>
  );
}

// One component per kind, so a channel asks for nothing a film needs.

function LiveHero({ pick, ...props }: KindProps<LivePick>) {
  const { key, ref, name, channel, programme } = pick;
  const art: HeroArt = { id: key, name, wide: programme?.icon, logo: channel.logoUrl, number: channel.number, sourceId: ref.sourceId, live: ref.contentType === 'live' };
  return (
    <Frame {...props} pick={pick} art={art}>
      <LiveWords pick={pick} source={props.sourceById.get(ref.sourceId)} favorite={props.favorites && props.favorites.has(key)} play={props.play} />
    </Frame>
  );
}

function TitleHero({ pick, ...props }: KindProps<TitlePick>) {
  const source = props.sourceById.get(pick.ref.sourceId);
  const facts = useTitleFacts(pick, source);
  const { title, wide, poster, pending } = facts;
  return (
    <Frame {...props} pick={pick} art={{ id: pick.key, name: title, wide, poster, sourceId: pick.ref.sourceId, pending }}>
      <TitleWords pick={pick} facts={facts} source={source} play={props.play} menuFor={props.menuFor} />
    </Frame>
  );
}

export function HomeHero(props: HomeHeroProps) {
  const pick = pickOnShow(props.picks, props.chosen);
  if (!pick) return null;
  return pick.kind === 'live' ? <LiveHero {...props} pick={pick} /> : <TitleHero {...props} pick={pick} />;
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
