/**
 * The picture at the top of a page and what is said over it (Hero.tsx), and a channel's own card where
 * there is no picture (Ident.tsx, NowTile.tsx): one picture dissolves into the next and none is ever
 * missing, a still too small is not blown up, what plays takes the still's place, and the words belong
 * to the page, not to the picture.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { forgetImageFailures } from '@/api/images';

const asked = vi.hoisted(() => ({ rooms: [] as unknown[], opened: 0, toggled: 0, seeds: new Map<string, { c: number; h: number } | null>() }));
vi.mock('../ambient', async (orig) => ({ ...(await orig<typeof import('../ambient')>()), useRoom: (art: unknown) => void asked.rooms.push(art) }));
vi.mock('../playFromShell', () => ({ openPlayer: async () => void asked.opened++, togglePlayer: async () => void asked.toggled++, playFromShell: async () => undefined }));
vi.mock('@/features/player/components/HeroStage', () => ({ default: ({ melt }: { melt: string }) => <div data-testid="moving" data-melt={melt} /> }));
vi.mock('@/ui/artSeed', async (orig) => ({ ...(await orig<typeof import('@/ui/artSeed')>()), useArtSeed: (src?: string | null) => (src ? asked.seeds.get(src) : null) }));
vi.mock('react-i18next', async (orig) => ({ ...(await orig<typeof import('react-i18next')>()), useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));

const { Hero, HeroActions, HeroPlay } = await import('../Hero');
const { Ident, Shot, ShotLogo } = await import('../Ident');
const { NowTile } = await import('../NowTile');
const { usePlaying } = await import('../playing');
const { identTones, nameSeed } = await import('@/ui');

type Art = NonNullable<Parameters<typeof Hero>[0]['art']>;
const WIDE = 'http://img.test/wide.jpg';
const POSTER = 'http://img.test/poster.jpg';
const LOGO = 'http://img.test/logo.png';
const film = (over: Partial<Art> = {}): Art => ({ id: 'film', name: 'Fathom', wide: WIDE, poster: POSTER, sourceId: 's1', ...over });

const pictures = () => [...document.querySelectorAll<HTMLImageElement>('[data-hero-art] img')];
const of = (img: HTMLImageElement) => new URL(img.src, window.location.href).searchParams.get('url') ?? img.src;
const load = (img: HTMLImageElement, w = 1280, h = 720) => {
  Object.defineProperty(img, 'naturalWidth', { configurable: true, value: w });
  Object.defineProperty(img, 'naturalHeight', { configurable: true, value: h });
  fireEvent.load(img);
};
const failAll = (url: string) => {
  for (let i = 0; i < 4; i++) {
    const img = pictures().find((p) => of(p) === url);
    if (!img) return;
    fireEvent.error(img);
  }
};
/** The layers that show: a picture is invisible until it can be shown whole. */
const layers = () => [...document.querySelectorAll('[data-hero-art] > div > span')];
const visible = () => layers().filter((l) => !l.className.includes('opacity-0'));

beforeEach(() => {
  vi.useFakeTimers();
  forgetImageFailures();
  asked.rooms.length = 0;
  asked.opened = 0;
  asked.toggled = 0;
  asked.seeds.clear();
  usePlaying.setState({ item: null, movable: false, inHero: false });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the picture', () => {
  it('comes once it can be shown whole, and gives the page its colour', () => {
    render(
      <Hero size="title" art={film()}>
        <h1>Fathom</h1>
      </Hero>,
    );
    expect(pictures().map(of)).toEqual([WIDE]);
    expect(visible()).toHaveLength(0);
    load(pictures()[0]!);
    expect(visible()).toHaveLength(1);
    expect(asked.rooms.at(-1)).toEqual({ url: WIDE, name: 'Fathom', sourceId: 's1' });
    // Nothing of it is read out: the words say what it is.
    expect(document.querySelector('[data-hero-art]')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('dissolves into the next one, and only then the last one goes', () => {
    const page = (art: Art) => (
      <Hero size="home" art={art}>
        <h1>{art.name}</h1>
      </Hero>
    );
    const view = render(page(film()));
    load(pictures()[0]!);
    view.rerender(page(film({ id: 'next', name: 'Quiet Coast', wide: 'http://img.test/next.jpg' })));
    // Still the first, until the second has loaded.
    expect(visible()).toHaveLength(1);
    expect(layers()).toHaveLength(2);
    load(pictures()[1]!);
    expect(visible()).toHaveLength(2);
    act(() => vi.advanceTimersByTime(1000));
    expect(pictures().map(of)).toEqual(['http://img.test/next.jpg']);
    // A quick run through several leaves two at most.
    for (const n of [1, 2, 3, 4]) view.rerender(page(film({ id: `n${n}`, wide: `http://img.test/n${n}.jpg` })));
    expect(layers().length).toBeLessThanOrEqual(2);
  });

  it('waits with the last one while the next is still being looked up', () => {
    const view = render(
      <Hero size="home" art={film()}>
        <h1>a</h1>
      </Hero>,
    );
    load(pictures()[0]!);
    const rooms = asked.rooms.length;
    view.rerender(
      <Hero size="home" art={film({ id: 'next', wide: undefined, poster: undefined, pending: true })}>
        <h1>b</h1>
      </Hero>,
    );
    expect(pictures().map(of)).toEqual([WIDE]);
    // The room waits with it.
    expect(asked.rooms.slice(rooms)).toEqual([null]);
  });

  it('one that is upright, or too small for a window, is shown whole over a field of its colours', () => {
    for (const [w, h] of [
      [640, 480 * 2],
      [320, 180],
    ] as const) {
      render(
        <Hero size="home" art={film()}>
          <h1>a</h1>
        </Hero>,
      );
      load(pictures()[0]!, w, h);
      expect(pictures().map(of)).toEqual([WIDE, WIDE]);
      expect(pictures()[0]!.className).toContain('blur');
      expect(pictures()[1]!.className).toContain('object-contain');
      cleanup();
    }
  });

  it('the poster for a title without a wide picture, or with one that does not load', () => {
    render(
      <Hero size="title" art={film()}>
        <h1>a</h1>
      </Hero>,
    );
    failAll(WIDE);
    expect(pictures().map(of)).toEqual([POSTER, POSTER]);
    expect(visible()).toHaveLength(0);
    load(pictures()[0]!, 400, 600);
    expect(visible()).toHaveLength(1);
  });

  it('the second poster when the first does not load, also when it becomes known only later', () => {
    const SECOND = 'http://img.test/second.jpg';
    const page = (art: Art) => (
      <Hero size="title" art={art}>
        <h1>Fathom</h1>
      </Hero>
    );
    const view = render(page(film({ wide: null })));
    load(pictures()[0]!, 500, 750);
    // It is the same picture still: nothing dissolves because there is now another one behind it.
    view.rerender(page(film({ wide: null, posterFallback: SECOND })));
    expect(layers()).toHaveLength(1);
    expect(new Set(pictures().map(of))).toEqual(new Set([POSTER]));
    failAll(POSTER);
    expect(new Set(pictures().map(of))).toEqual(new Set([SECOND]));
    expect(layers()).toHaveLength(1);
  });

  it("the channel's own card when there is no picture at all: never an empty top", () => {
    render(
      <Hero size="live" art={{ id: 'ch', name: 'Harbor News', number: 7, live: true }}>
        <h1>a</h1>
      </Hero>,
    );
    expect(document.querySelector('[data-hero-art] [data-ident]')!.textContent).toBe('7');
    expect(visible()).toHaveLength(1);
    // Nothing known yet is a plain page, not somebody's card.
    cleanup();
    render(
      <Hero size="live" art={null}>
        <h1>a</h1>
      </Hero>,
    );
    expect(document.querySelector('[data-ident]')).toBeNull();
  });

  it('a drawing of the page itself in place of that card, with the colour it lends the room', () => {
    const tint = { c: 0.1, h: 250 };
    const page = (art: Partial<Art>) => (
      <Hero size="sports" art={{ id: 'game', name: 'Gales at Harbors', live: true, backdrop: <i data-testid="drawn" />, tint, ...art }}>
        <h1>a</h1>
      </Hero>
    );
    const view = render(page({}));
    expect(document.querySelector('[data-hero-art]')!.contains(screen.getByTestId('drawn'))).toBe(true);
    expect(document.querySelector('[data-ident]')).toBeNull();
    expect(asked.rooms.at(-1)).toMatchObject({ name: 'Gales at Harbors', fallback: tint });
    // A still of it has the picture, and the drawing is only there when none loads.
    view.rerender(page({ id: 'still', wide: WIDE }));
    load(pictures()[0]!);
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.queryByTestId('drawn')).toBeNull();
  });
});

describe('what plays', () => {
  const page = (playing: boolean) => (
    <Hero size="live" art={{ id: 'ch', name: 'Harbor News', live: true }} playing={playing}>
      <h1>a</h1>
    </Hero>
  );

  it('takes the place of the still, which stays until the first frame is there', async () => {
    vi.useRealTimers();
    usePlaying.setState({ movable: true });
    const view = render(page(true));
    expect((await screen.findByTestId('moving')).dataset['melt']).toBe('tv');
    const still = () => document.querySelector('[data-hero-art] > div')!.className;
    expect(still()).not.toContain('opacity-0');
    act(() => usePlaying.setState({ inHero: true }));
    expect(still()).toContain('opacity-0');
    // Another page is about something else: its still stays.
    view.rerender(page(false));
    expect(screen.queryByTestId('moving')).toBeNull();
    expect(still()).not.toContain('opacity-0');
  });

  it('a press on it gives it the whole window; a station, which has no picture, offers none', async () => {
    vi.useRealTimers();
    usePlaying.setState({ movable: true });
    render(page(true));
    fireEvent.click(screen.getByRole('button', { name: 'windowFill' }));
    expect(asked.opened).toBe(1);
    act(() => usePlaying.setState({ movable: false }));
    expect(screen.queryByRole('button', { name: 'windowFill' })).toBeNull();
  });
});

describe('the white button', () => {
  it('starts what the page is about; while that plays, it gives it the whole window and starts nothing', () => {
    const start = vi.fn();
    const view = render(
      <HeroPlay playing={false} onPlay={start}>
        Watch live
      </HeroPlay>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Watch live' }));
    expect(start).toHaveBeenCalledTimes(1);
    expect(asked.opened).toBe(0);
    view.rerender(
      <HeroPlay playing onPlay={start}>
        Watch live
      </HeroPlay>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'windowFill' }));
    expect(start).toHaveBeenCalledTimes(1);
    expect(asked.opened).toBe(1);
  });

  it('pauses the station that plays, and goes on with it: there is no picture to give the window to', () => {
    const start = vi.fn();
    const ref = { sourceId: 's1', contentType: 'radio' as const, itemId: '3' };
    const now = (station: 'on' | 'paused') => act(() => usePlaying.setState({ item: { ref, isLive: true, title: 'Jazz FM', station } }));
    now('on');
    render(
      <HeroPlay playing onPlay={start}>
        Play
      </HeroPlay>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'pause' }));
    now('paused');
    fireEvent.click(screen.getByRole('button', { name: 'play' }));
    expect(asked.toggled).toBe(2);
    expect(asked.opened).toBe(0);
    expect(start).not.toHaveBeenCalled();
  });

  it('what plays can always be opened, also when it could not be started from here', () => {
    const view = render(
      <HeroPlay playing={false} disabled onPlay={() => undefined}>
        Play
      </HeroPlay>,
    );
    expect(screen.getByRole<HTMLButtonElement>('button').disabled).toBe(true);
    view.rerender(
      <HeroPlay playing disabled onPlay={() => undefined}>
        Play
      </HeroPlay>,
    );
    expect(screen.getByRole<HTMLButtonElement>('button').disabled).toBe(false);
  });
});

describe('the words', () => {
  it('stand in the page in reading order: what it is, what to do, what is beside and under them', () => {
    render(
      <Hero size="home" art={film()} words={{ id: 'panel', role: 'tabpanel' }} aside={<button type="button">Games</button>} below={<p>stills</p>}>
        <h1>Fathom</h1>
        <HeroActions>
          <button type="button">Play</button>
        </HeroActions>
      </Hero>,
    );
    const panel = screen.getByRole('tabpanel');
    expect(panel.id).toBe('panel');
    expect(panel.textContent).toBe('FathomPlay');
    // Where the arrow keys enter a page (arrowFlow.ts).
    expect(document.querySelector('[data-hero] [data-hero-actions] button')!.textContent).toBe('Play');
    expect(document.querySelector('[data-hero]')!.textContent).toBe('FathomPlayGamesstills');
  });
});

describe('beside a picture shown whole', () => {
  const words = () => screen.getByRole('heading').parentElement!;
  /** What the newest picture is, in the words' own terms: the selector they give way by. */
  const beside = () => document.querySelector<HTMLElement>('[data-hero]')!.querySelector<HTMLElement>(':last-child > [data-hero-framed]')?.dataset.heroFramed;
  const page = (art: Art) => (
    <Hero size="home" art={art}>
      <h1>{art.name}</h1>
    </Hero>
  );

  it('the words end before it, so that no button stands on a poster in a small window', () => {
    const view = render(page(film({ wide: undefined })));
    // From the start, not once it has loaded: the buttons would move.
    expect(beside()).toBe('poster');
    expect(words().className).toContain('group-has-[:last-child>[data-hero-framed=poster]]/hero:max-w-');
    expect(words().closest('.group\\/hero')).toBe(document.querySelector('[data-hero]'));
    // One that fills the window leaves them their whole width, also while the poster dissolves under it.
    view.rerender(page(film({ id: 'next' })));
    expect(layers()).toHaveLength(2);
    expect(beside()).toBeUndefined();
    view.unmount();
    render(page(film()));
    load(pictures()[0]!, 480, 270);
    expect(beside()).toBe('still');
    expect(words().className).toContain('group-has-[:last-child>[data-hero-framed=still]]/hero:max-w-');
  });

  it('not while what it is of plays: the moving picture has the whole top', () => {
    usePlaying.setState({ movable: true });
    render(
      <Hero size="home" art={film({ wide: undefined })} playing>
        <h1>Fathom</h1>
      </Hero>,
    );
    expect(words().className).not.toContain('data-hero-framed');
  });
});

describe("a channel's own card", () => {
  /** jsdom drops a colour it cannot parse; the tones are hex, so they stay. */
  const fill = (el: Element) => (el as HTMLElement).style.background;

  it('is lit in the colours of its logo, once that is read, and plain until then', () => {
    const view = render(<Ident name="Harbor News" logo={LOGO} />);
    const card = () => document.querySelector('[data-ident]')!;
    expect(fill(card())).toBe('');
    asked.seeds.set(LOGO, { c: 0.12, h: 25 });
    view.rerender(<Ident name="Harbor News " logo={LOGO} />);
    const [light, dark] = identTones({ c: 0.12, h: 25 });
    const hex = (c: string) => {
      const el = document.createElement('i');
      el.style.color = c;
      return el.style.color;
    };
    expect(fill(card())).toContain(hex(light));
    expect(fill(card())).toContain(hex(dark));
  });

  it('stands higher at the top of a page that has buttons at the same end', () => {
    const top = (aside?: ReactNode) => (
      <Hero size="live" art={{ id: 'c1', name: 'Low Tide Jazz', logo: LOGO, live: true }} aside={aside}>
        <h1>Low Tide Jazz</h1>
      </Hero>
    );
    const view = render(top());
    expect(document.querySelector('[data-hero-art]')!.className).not.toContain('--ident-at');
    view.rerender(top(<button type="button">Multi-view</button>));
    expect(document.querySelector('[data-hero-art]')!.className).toContain('--ident-at');
    expect(document.querySelector('[data-ident] > span')!.className).toContain('--ident-at');
    // On a phone, where several do not fit beside each other, they wrap instead of running out of the window.
    expect(screen.getByRole('button', { name: 'Multi-view' }).parentElement!.className).toMatch(/max-w-full.*flex-wrap/);
  });

  it('without a logo in the colour of its name, with its number large and faint', () => {
    render(<Ident name="Metro Sport" number={24} />);
    const card = document.querySelector('[data-ident]')!;
    expect(card.textContent).toBe('24');
    expect(card.getAttribute('aria-hidden')).toBe('true');
    const [light] = identTones(nameSeed('Metro Sport'));
    expect(fill(card)).not.toBe('');
    expect(light).toMatch(/^#/);
  });

  it('shows the logo in a box of its own shape, once it is there', () => {
    asked.seeds.set(LOGO, null);
    render(<Ident name="Harbor News" logo={LOGO} />);
    const img = document.querySelector<HTMLImageElement>('[data-ident] img')!;
    expect(img.className).toContain('opacity-0');
    load(img, 80, 40);
    expect(img.className).not.toContain('opacity-0');
    expect(img.style.aspectRatio).toBe('2');
  });

  it('`bare` is the colour alone, for a card that has the logo elsewhere', () => {
    render(<Ident name="Harbor News" logo={LOGO} number={7} bare />);
    expect(document.querySelector('[data-ident]')!.innerHTML).toBe('');
  });
});

describe('a still of what a channel airs', () => {
  it("is the programme's picture, and the channel's card where there is none", () => {
    const view = render(<Shot still={WIDE} name="Harbor News" number={7} width={96} />);
    expect(document.querySelector('[data-ident]')).toBeNull();
    expect(document.querySelectorAll('img')).toHaveLength(1);
    view.rerender(<Shot still={undefined} name="Harbor News" number={7} width={96} />);
    expect(document.querySelector('[data-ident]')!.textContent).toBe('7');
  });

  it('has the logo in a corner only where there is one', () => {
    const view = render(<ShotLogo name="Harbor News" logo={null} size={24} />);
    expect(view.container.innerHTML).toBe('');
    view.rerender(<ShotLogo name="Harbor News" logo={LOGO} size={24} />);
    expect(view.container.innerHTML).not.toBe('');
  });
});

describe('a tile of what is on', () => {
  it('is one button that says the programme, the channel and how long is left', () => {
    const onClick = vi.fn();
    render(<NowTile title="Evening Report" line="Harbor News" left="19m left" progress={0.4} name="Harbor News" number={7} onClick={onClick} />);
    const tile = screen.getByRole('button');
    expect(tile.textContent).toContain('Evening Report');
    expect(tile.textContent).toContain('Harbor News');
    expect(tile.textContent).toContain('19m left');
    // The bar under it says the same as the words, so it is not read.
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(tile.getAttribute('aria-current')).toBeNull();
    fireEvent.click(tile);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('is marked while it is what plays, and has no bar without a guide', () => {
    render(<NowTile title="Harbor News" line="No guide for this channel" name="Harbor News" current />);
    expect(screen.getByRole('button').getAttribute('aria-current')).toBe('true');
    expect(document.querySelector('[style*="width"]')).toBeNull();
  });
});
