import { Maximize2, Pause, Play } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { Button, cn, motionOff, QUARTER_BLUR, useImageChain, type ButtonProps, type RoomSeed } from '@/ui';

import { useRoom } from './ambient';
import { Ident } from './Ident';
import { openPlayer, togglePlayer } from './playFromShell';
import { usePlaying } from './playing';

/** The picture that plays, once a page is about it. Player code: only asked for while something plays. */
const HeroStage = lazy(() => import('@/features/player/components/HeroStage'));

/** What the picture at the top of a page is of, best first: a wide one, a poster, a channel's own card. */
export interface HeroArt {
  /** Which item this is. The picture and the words change with it. */
  id: string;
  /** The title's or the channel's name: the colour of one with no picture at all. */
  name: string;
  /** A backdrop, or a programme's still, as its own address (not a cache URL). */
  wide?: string | null | undefined;
  /** An upright poster, for a title with no wide picture. */
  poster?: string | null | undefined;
  /** Another poster, for when that one does not load. It may become known later. */
  posterFallback?: string | null | undefined;
  /** A channel's logo, for one whose programme has no picture. */
  logo?: string | null | undefined;
  /** A channel's number, for one without a logo either. */
  number?: number | null | undefined;
  sourceId?: string | undefined;
  /**
   * A live channel's: the words leave the top rows of the picture free, because that is where
   * broadcasters put the score, and while it plays the picture starts under the top bar.
   */
  live?: boolean;
  /** Its picture is still being looked up: the one on screen stays until then. */
  pending?: boolean;
  /** Drawn from edge to edge where there is no picture, instead of the channel's own card (a match-up in its teams' colours). */
  backdrop?: ReactNode;
  /** The room's colour where there is no picture, instead of the name's. */
  tint?: RoomSeed | undefined;
}

export type HeroSize = 'home' | 'live' | 'browse' | 'sports' | 'title';

/** The room each kind of page gives its picture, never taller than the picture itself is at that width. */
const HEIGHT: Record<HeroSize, string> = {
  home: '[--hero-h:clamp(25.5rem,min(62vh,54vw),58rem)] sm:min-h-(--hero-h)',
  live: '[--hero-h:clamp(23rem,min(54vh,50vw),50rem)] sm:min-h-(--hero-h)',
  browse: '[--hero-h:clamp(18.5rem,min(43vh,46vw),44rem)] sm:min-h-(--hero-h)',
  sports: '[--hero-h:clamp(21.5rem,min(50vh,48vw),46rem)] sm:min-h-(--hero-h)',
  title: '[--hero-h:clamp(25rem,min(63vh,54vw),62rem)] [@media(max-height:820px)]:[--hero-h:clamp(23.5rem,min(56vh,54vw),62rem)] sm:min-h-(--hero-h)',
};

/** How long a picture dissolves in (--duration-wash) before the one under it goes. */
const DISSOLVE_MS = 720;
/** A "wide" picture that is upright, or smaller than this, is shown whole beside a field of its colours. */
const WIDE_ENOUGH = 1.25;
const LARGE_ENOUGH = 560;

/** The place of a picture shown whole: its height, and how far from the inline end it stands. The words read it too. */
const FRAME =
  '[--frame-h:min(44vh,27vw,var(--hero-h,100vh)-var(--top-bar)-2.5rem)] [--frame-end:9vw] max-[1000px]:[--frame-end:var(--page-gutter)]';

/** Shown whole at the inline end, clear of the words and of what follows the hero: an upright poster, or a still too small to fill a window. */
const FRAMED =
  'absolute top-[calc(var(--top-bar)+1.25rem)] end-(--frame-end) h-(--frame-h) max-w-[34vw] rounded-lg object-contain shadow-3 max-sm:start-1/2 max-sm:end-auto max-sm:top-[4.75rem] max-sm:h-[38vw] max-sm:max-w-[70vw] max-sm:-translate-x-1/2 max-sm:rtl:translate-x-1/2';

/** The words end before the picture the hero shows whole (the newest one: another may be dissolving under it). */
const BESIDE_FRAMED =
  'sm:group-has-[:last-child>[data-hero-framed=poster]]/hero:max-w-[min(var(--words-w),calc(100%+var(--page-gutter)-var(--frame-end)-var(--frame-h)*2/3-1rem))] ' +
  'sm:group-has-[:last-child>[data-hero-framed=still]]/hero:max-w-[min(var(--words-w),calc(100%+var(--page-gutter)-var(--frame-end)-34vw-1rem))]';

/** A field of the picture's own colours, melting into the room. */
function Field({ url, onLoad, onError }: { url: string; onLoad?: () => void; onError?: () => void }) {
  return (
    <span className="absolute inset-0 block overflow-hidden melt">
      <img src={url} alt="" draggable={false} decoding="async" referrerPolicy="no-referrer" onLoad={onLoad} onError={onError} className={cn(QUARTER_BLUR, 'opacity-85 saturate-150')} />
    </span>
  );
}

/** One picture, invisible until it can be shown whole: then it dissolves in over the last one. */
function HeroPicture({ art, onReady }: { art: HeroArt; onReady: () => void }) {
  const wide = useImageChain([art.wide], art.sourceId);
  // The poster comes in for a missing wide picture, and for one that turned out not to load.
  const poster = useImageChain(wide.failed ? [art.poster, art.posterFallback] : [], art.sourceId);
  const [framed, setFramed] = useState(false);
  const [shown, setShown] = useState(false);
  const ready = useRef(onReady);
  ready.current = onReady;
  const show = useCallback(() => {
    setShown(true);
    ready.current();
  }, []);
  const none = wide.failed && poster.failed;
  useEffect(() => {
    if (none) show();
  }, [none, show]);
  return (
    <span className={cn('absolute inset-0 block', shown ? 'motion-safe:animate-dissolve' : 'opacity-0')}>
      {wide.url ? (
        framed ? (
          <>
            <Field url={wide.url} />
            <img src={wide.url} alt="" draggable={false} referrerPolicy="no-referrer" className={FRAMED} data-hero-framed="still" />
          </>
        ) : (
          <span className="absolute inset-0 block overflow-hidden melt">
            <img
              key={wide.url}
              src={wide.url}
              alt=""
              draggable={false}
              decoding="async"
              fetchPriority="high"
              referrerPolicy="no-referrer"
              className="size-full object-cover object-[50%_32%]"
              onError={wide.onError}
              onLoad={(e) => {
                const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
                if (w < LARGE_ENOUGH || w < h * WIDE_ENOUGH) setFramed(true);
                show();
              }}
            />
          </span>
        )
      ) : poster.url ? (
        <>
          <Field url={poster.url} onLoad={show} onError={poster.onError} />
          <img src={poster.url} alt="" draggable={false} referrerPolicy="no-referrer" className={FRAMED} data-hero-framed="poster" />
        </>
      ) : (
        <span className="absolute inset-0 block melt">{art.backdrop ?? <Ident name={art.name} logo={art.logo} number={art.number} sourceId={art.sourceId} hero />}</span>
      )}
    </span>
  );
}

interface Layer {
  key: number;
  id: string;
  art: HeroArt;
}

const pictureOf = (a: HeroArt): string => [a.id, a.wide, a.poster, a.logo, a.number].map((v) => v ?? '').join('\n');

/** The pictures on show: the current one, and the one before it until the current one has dissolved in. */
function HeroPictures({ art }: { art: HeroArt | null }) {
  const [layers, setLayers] = useState<readonly Layer[]>([]);
  const next = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const id = art && !art.pending ? pictureOf(art) : null;
  const latest = useRef(art);
  latest.current = art;
  useLayoutEffect(() => {
    if (id === null || !latest.current) return;
    const layer: Layer = { key: next.current++, id, art: latest.current };
    clearTimeout(timer.current);
    // Two at most: a quick run through several leaves the last one shown under the newest.
    setLayers((all) => (all.at(-1)?.id === id ? all : [...all.slice(-1), layer]));
  }, [id]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const settle = (key: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setLayers((all) => (all.at(-1)?.key === key ? all.slice(-1) : all)), motionOff() ? 0 : DISSOLVE_MS);
  };
  return layers.map((l) => <HeroPicture key={l.key} art={art && l.id === id ? art : l.art} onReady={() => settle(l.key)} />);
}

/** Over a picture that plays: the picture itself is a button, and lets it have the whole window. */
export function HeroOpen({ className }: { className?: string }) {
  const { t } = useTranslation('player');
  return (
    <button
      type="button"
      onClick={() => void openPlayer()}
      data-testid="hero-open"
      className={cn(
        'group/open absolute start-[48%] end-0 top-(--top-bar) bottom-0 grid place-items-center rounded-xl -outline-offset-8 max-sm:inset-x-0 max-sm:top-15 max-sm:bottom-auto max-sm:h-[56.25vw]',
        className,
      )}
    >
      <span className="inline-flex h-11 scale-94 items-center gap-2 rounded-control bg-deep pe-4.5 ps-3.75 text-ui font-semibold text-fg opacity-0 group-hover/open:scale-100 group-hover/open:opacity-100 group-focus-visible/open:scale-100 group-focus-visible/open:opacity-100 motion-safe:transition-[opacity,scale] motion-safe:duration-(--duration-fast)">
        <Maximize2 aria-hidden size={16} />
        {t('windowFill')}
      </span>
    </button>
  );
}

export interface HeroBackdropProps {
  /** Null while the page does not know yet what it is about. */
  art: HeroArt | null;
  /** This is what plays: the moving picture itself takes the still's place. */
  playing?: boolean;
  /** The words start right under the bar, over a live picture too, so the shade does. */
  high?: boolean;
  /** How tall the picture is. */
  className?: string;
}

/**
 * The picture itself, with the shades the words and the bar stand on, and the room in its colour.
 * Hero draws it; so does a page whose words have a frame of their own (the guide, whose top gives
 * way to the grid).
 */
export function HeroBackdrop({ art, playing = false, high = false, className }: HeroBackdropProps) {
  const known = art && !art.pending ? art : null;
  useRoom(known && { url: known.wide ?? known.poster ?? known.logo, name: known.name, fallback: known.tint, ...(known.sourceId ? { sourceId: known.sourceId } : {}) });
  const movable = usePlaying((s) => s.movable) && playing;
  const moving = usePlaying((s) => s.inHero) && playing;
  const live = !!art?.live;
  const onAir = live && moving;
  const clear = onAir && !high;
  return (
    <div aria-hidden data-hero-art="" className={cn('pointer-events-none absolute inset-x-0 top-0 -z-1', FRAME, className)}>
      <div className={cn('absolute inset-0 motion-safe:transition-opacity motion-safe:duration-500', moving && 'opacity-0 motion-safe:delay-300')}>
        <HeroPictures art={art} />
      </div>
      {movable && (
        <Suspense fallback={null}>
          <div className={cn('absolute inset-x-0', live ? 'top-15 h-full max-sm:h-[min(92vh,56.25vw)]' : 'inset-y-0')}>
            <HeroStage melt={live ? 'tv' : 'still'} />
          </div>
        </Suspense>
      )}
      {/* The shade under the words: two, because a mask cannot turn into another one. */}
      <span className={cn('absolute inset-0 max-sm:hidden motion-safe:transition-opacity motion-safe:duration-(--duration-wash)', clear && 'opacity-0')}>
        <span className="absolute inset-0 bg-deep room-wash melt-shade" />
      </span>
      <span className={cn('absolute inset-0 max-sm:hidden motion-safe:transition-opacity motion-safe:duration-(--duration-wash)', !clear && 'opacity-0')}>
        <span className="absolute inset-0 bg-deep room-wash melt-shade melt-shade-tv" />
      </span>
      {/* And one behind the bar. */}
      <span className={cn('absolute inset-x-0 top-0 h-28 motion-safe:transition-opacity motion-safe:duration-(--duration-wash)', onAir && 'opacity-50')}>
        <span className="absolute inset-0 bg-deep room-wash mask-[linear-gradient(rgb(0_0_0/0.72),rgb(0_0_0/0.4)_45%,transparent)]" />
      </span>
    </div>
  );
}

export interface HeroProps extends Omit<ComponentPropsWithRef<'section'>, 'children'> {
  size: HeroSize;
  /** Null while the page does not know yet what it is about. */
  art: HeroArt | null;
  /** This is what plays: the moving picture itself takes the still's place. */
  playing?: boolean;
  /** The words: a Billing, a line about it, Facts, the buttons (HeroActions). They arrive one by one, again for each item. */
  children: ReactNode;
  /** Attributes for the element around the words (Home's are the panel of its row of stills). */
  words?: Omit<ComponentPropsWithRef<'div'>, 'children' | 'className'> | undefined;
  /** At the inline end, level with the buttons. */
  aside?: ReactNode;
  /** Under the words, still over the picture. */
  below?: ReactNode;
}

/**
 * The top of a page: a picture from edge to edge behind the bar, what it is of over it, and the few
 * things to do about it. It gives the page its colour, melts into it at its foot, and the page's
 * content starts over its last rows. When the item is what plays, the still gives way to the moving
 * picture. On a phone the picture is on top and the words are below it.
 *
 * The page sets `header.bare`, and its container is `relative isolate`, so the picture stays under
 * what follows.
 */
export function Hero({ size, art, playing = false, children, words, aside, below, className, ...rest }: HeroProps) {
  const movable = usePlaying((s) => s.movable) && playing;
  const live = !!art?.live;
  // A game's words are its score, large, so they may stand where the broadcaster has it small.
  const high = size === 'sports';
  // Chips and buttons follow, from one end to the other, on the picture's last rows. Home has its rows there.
  const foot = size !== 'home';
  return (
    <section data-hero={size} className={cn('group/hero relative -mt-(--top-bar) grid shrink-0 grid-cols-[minmax(0,1fr)]', FRAME, HEIGHT[size], className)} {...rest}>
      {/* A channel's logo stands above what `aside` puts at the same end. */}
      <div className={cn('pointer-events-none absolute inset-x-0 top-0 -z-1 h-[calc(100%+9rem)]', foot && 'sm:melt-foot')}>
        <HeroBackdrop art={art} playing={playing} high={high} className={cn('h-[min(92vh,56.25vw)] max-sm:h-[74vw]', aside && 'sm:[--ident-at:30%]')} />
      </div>
      {movable && <HeroOpen />}
      <div
        className={cn(
          'pointer-events-none relative flex min-w-0 flex-col justify-end gap-5 px-(--page-gutter) max-sm:pb-4',
          below ? 'pb-4' : size === 'live' || size === 'home' ? 'pb-7' : 'pb-5',
          high
            ? 'pt-[calc(var(--top-bar)+0.125rem)] max-sm:pt-[calc(56.25vw+0.5rem)]'
            : live
              ? 'pt-[calc(var(--top-bar)-0.625rem+5.9vw)] max-sm:pt-[calc(56.25vw+0.5rem)]'
              : 'pt-[calc(var(--top-bar)+0.125rem)] max-sm:pt-[calc(74vw-2.5rem)]',
        )}
      >
        <div className="flex min-w-0 flex-wrap items-end justify-between gap-x-10 gap-y-4">
          <div
            key={art?.id}
            {...words}
            className={cn(
              'pointer-events-auto grid max-w-(--words-w) min-w-0 flex-[1_1_18rem] grid-cols-[minmax(0,1fr)] gap-3 words-in max-sm:gap-2.5',
              size === 'title' ? '[--words-w:58rem]' : '[--words-w:41rem]',
              !movable && BESIDE_FRAMED,
            )}
          >
            {children}
          </div>
          {aside && <div className="pointer-events-auto flex max-w-full shrink-0 flex-wrap items-center gap-2.5">{aside}</div>}
        </div>
        {below && <div className="pointer-events-auto min-w-0">{below}</div>}
      </div>
    </section>
  );
}

/** What it is about, in two lines, under a Billing. `quietOn` drops it first where a window is low. */
export function HeroText({ className, ...rest }: ComponentPropsWithRef<'p'>) {
  return <p dir="auto" className={cn('line-clamp-2 max-w-[35rem] text-[1.0625rem] leading-normal text-pretty text-match-parent text-white/90', className)} {...rest} />;
}

/** The buttons of a hero: the white one first. */
export function HeroActions({ className, ...rest }: ComponentPropsWithRef<'div'>) {
  return <div data-hero-actions="" className={cn('mt-2 flex flex-wrap items-center gap-2.5 max-sm:mt-1.5 max-sm:gap-2', className)} {...rest} />;
}

const PLAY = <Play aria-hidden size={18} className="fill-current" />;

export interface HeroPlayProps extends Omit<ButtonProps, 'variant' | 'size' | 'onClick'> {
  /** What the page is about plays in the app already (useIsPlaying). */
  playing: boolean;
  onPlay(): void;
}

/**
 * The white button of a hero: it starts what the page is about. While that plays already, it gives it
 * the whole window instead, which asks the provider for nothing. A radio station has no picture for
 * the window: that one it pauses, and goes on with.
 */
export function HeroPlay({ playing, onPlay, icon, disabled, children, ...rest }: HeroPlayProps) {
  const { t } = useTranslation('player');
  const station = usePlaying((s) => s.item?.station);
  const now = !playing
    ? { icon: icon ?? PLAY, words: children, press: onPlay }
    : station === 'paused'
      ? { icon: PLAY, words: t('play'), press: togglePlayer }
      : station
        ? { icon: <Pause aria-hidden size={18} className="fill-current" />, words: t('pause'), press: togglePlayer }
        : { icon: <Maximize2 aria-hidden size={18} />, words: t('windowFill'), press: openPlayer };
  return (
    <Button variant="primary" size="lg" icon={now.icon} disabled={disabled && !playing} onClick={() => void now.press()} {...rest}>
      {now.words}
    </Button>
  );
}
