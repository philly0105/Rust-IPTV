/**
 * What the shell's own player bar shows while this page is closed (Rust `player_bar`, `watch.rs`).
 * The controls are read off the page's own while they show, so the bar has the same ones, in the
 * same order and language. The programmes of the next hours go along: the bar moves on to the next
 * one by itself.
 */

import i18next from 'i18next';

import { rpc } from '@/api/transport';
import type { EpgProgram, PlayerSource } from '@/api/types';
import { formatClock, ms } from '@/features/live/lib/epgTime';
import { plainChannelName } from '@/lib/channelName';
import { intlLocale } from '@/lib/intl';
import { timeLeftText } from '@/lib/timeLeft';
import { useScaleStore } from '@/ui/scale';

import { SEEK_STEP_JL } from './format';
import { fetchDescription } from './nowNext';
import { canZap, peekSettings, usePlayerStore, zap } from './store';

/** One of the page's controls, by its `data-ctl`. */
interface BarControl {
  id: string;
  label: string;
  on?: boolean;
  disabled?: boolean;
}

interface BarProgramme {
  /** Unix seconds. */
  start: number;
  end: number;
  title: string;
  subtitle?: string;
  next?: string;
}

export interface NativeBar {
  title: string;
  subtitle?: string;
  channel?: string;
  number?: string;
  /** Said when no programme is on. */
  noGuide?: string;
  guide: BarProgramme[];
  isLive: boolean;
  canZap: boolean;
  /** 0xRRGGBB */
  accent: number;
  locale: string;
  rtl: boolean;
  uiScale: number;
  labels: Record<string, string>;
  controls: BarControl[];
}

const GUIDE_HOURS = 8;
const text = (selector: string): string | undefined => document.querySelector(selector)?.textContent?.trim() || undefined;

interface Seen {
  controls: BarControl[];
  shown: { url: string; title?: string; subtitle?: string; number?: string } | null;
}

/** sessionStorage: {@link Seen}, for a page opened again that never shows its controls before it closes. */
const SEEN_KEY = 'player.controls';

function seenBefore(): Seen {
  try {
    return JSON.parse(sessionStorage.getItem(SEEN_KEY) ?? 'null') as Seen | null ?? { controls: [], shown: null };
  } catch {
    return { controls: [], shown: null };
  }
}

let { controls, shown } = seenBefore();

/** Remembers the controls while they show; hidden ones are not in the page to be read. */
export function noteControls(): void {
  const root = document.querySelector('[data-testid="mpv-player"][data-cinema][data-chrome="shown"]');
  const url = usePlayerStore.getState().source?.url;
  if (!root || !url || root.hasAttribute('data-panel')) return;
  controls = [...root.querySelectorAll<HTMLButtonElement>('button[data-ctl]')].map((b) => ({
    id: b.dataset['ctl']!,
    label: b.getAttribute('aria-label') || b.textContent?.trim() || '',
    ...(b.getAttribute('aria-pressed') === 'true' ? { on: true } : {}),
    ...(b.disabled ? { disabled: true } : {}),
  }));
  const number = text('[data-testid="now-playing"] > p .tabular');
  const subtitle = text('[data-testid="player-subtitle"]');
  const title = text('[data-testid="player-title"]');
  shown = { url, ...(title ? { title } : {}), ...(subtitle ? { subtitle } : {}), ...(number ? { number } : {}) };
  sessionStorage.setItem(SEEN_KEY, JSON.stringify({ controls, shown } satisfies Seen));
}

/** `--color-accent-solid`, whatever notation the theme writes it in. */
function accent(): number {
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return 0xffffff;
  ctx.fillStyle = '#fff';
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--color-accent-solid').trim();
  ctx.fillRect(0, 0, 1, 1);
  const [r = 255, g = 255, b = 255] = ctx.getImageData(0, 0, 1, 1).data;
  return (r << 16) | (g << 8) | b;
}

/** "1h 48m left" as a template: the language's own words around `{h}` and `{m}`. */
function leftTemplate(minutes: number, parts: Record<string, number>): string {
  const lang = i18next.language;
  let out = timeLeftText(minutes, i18next.t, lang);
  for (const [name, value] of Object.entries(parts)) out = out.replace(new Intl.NumberFormat(intlLocale(lang)).format(value), `{${name}}`).replace(String(value), `{${name}}`);
  return out;
}

function labels(): Record<string, string> {
  const t = (key: string, vars?: Record<string, unknown>): string => i18next.t(`player:${key}`, vars);
  return {
    play: t('play'),
    pause: t('pause'),
    replay: t('replay'),
    back: t('back'),
    mute: t('mute'),
    unmute: t('unmute'),
    muted: t('muted'),
    volume: t('volume'),
    volumePercent: t('volumePercent', { percent: '{percent}' }),
    fullscreen: t('fullscreen'),
    exitFullscreen: t('exitFullscreen'),
    seek: t('seek'),
    skipBack: t('seekBack', { count: SEEK_STEP_JL }),
    skipForward: t('seekForward', { count: SEEK_STEP_JL }),
    previousChannel: t('previousChannel'),
    nextChannel: t('nextChannel'),
    startOver: i18next.t('vod:startOver'),
    live: t('live'),
    goLive: t('goLive'),
    lastChannel: t('lastChannel'),
    channelNumber: t('channelNumber', { number: '{number}' }),
    nextAt: t('nextAt', { time: '{time}', title: '{title}' }),
    zapLocked: t('zapLocked'),
    buffering: t('buffering'),
    hoursMinutesLeft: leftTemplate(11 * 60 + 22, { h: 11, m: 22 }),
    hoursLeft: leftTemplate(11 * 60, { h: 11 }),
    minutesLeft: leftTemplate(22, { m: 22 }),
    timeLeft: i18next.t('common:timeLeft', { time: '{time}' }),
  };
}

/** What `source`'s channel airs from now on, with the line that names what follows. */
async function guideOf(source: PlayerSource): Promise<BarProgramme[]> {
  const { ref } = source;
  if (!source.isLive || !ref) return [];
  const from = Date.now();
  const list: EpgProgram[] = await rpc('epg.programs', { ref, from: new Date(from).toISOString(), to: new Date(from + GUIDE_HOURS * 3_600_000).toISOString() }).catch(() => []);
  const locale = intlLocale(i18next.language);
  return Promise.all(
    list
      .filter((p) => ms(p.end) > from)
      .map(async (p, i, all) => {
        const after = all[i + 1];
        const subtitle = i < 2 ? await fetchDescription(ref, p).catch(() => undefined) : p.description?.trim();
        return {
          start: ms(p.start) / 1000,
          end: ms(p.end) / 1000,
          title: p.title,
          ...(subtitle ? { subtitle } : {}),
          ...(after ? { next: i18next.t('player:nextAt', { time: formatClock(ms(after.start), locale), title: after.title }) } : {}),
        };
      }),
  );
}

/** The bar for what plays now. */
export async function nativeBar(source: PlayerSource): Promise<NativeBar> {
  const seen = shown?.url === source.url ? shown : null;
  const name = source.isLive ? plainChannelName(source.title, peekSettings()?.stripCountryPrefix) : (seen?.title ?? source.title);
  const subtitle = source.isLive ? undefined : seen ? seen.subtitle : source.subtitle;
  return {
    title: name,
    ...(subtitle ? { subtitle } : {}),
    ...(source.isLive ? { channel: name, noGuide: i18next.t('player:zapNoGuide') } : {}),
    ...(seen?.number ? { number: seen.number } : {}),
    guide: await guideOf(source),
    isLive: source.isLive,
    canZap: canZap(usePlayerStore.getState()),
    accent: accent(),
    locale: intlLocale(i18next.language),
    rtl: document.documentElement.dir === 'rtl',
    uiScale: useScaleStore.getState().uiScale,
    labels: labels(),
    controls,
  };
}

/** sessionStorage: what the user pressed on the native bar that only the page can do. */
const ASK_KEY = 'player.ask';
const ASK_WAIT_MS = 5000;

interface Ask {
  /** `data-ctl` of the control to press. */
  ctl?: string;
  /** Or a key to press again. */
  key?: string;
  code?: string;
  shift?: boolean;
  ctrl?: boolean;
  alt?: boolean;
  /** Or a channel change only the page can make, pressed this often. */
  zap?: 'up' | 'down';
  times?: number;
}

/** Does in this page what was pressed on the native bar before it opened. */
export function runAsk(): void {
  const raw = sessionStorage.getItem(ASK_KEY);
  sessionStorage.removeItem(ASK_KEY);
  if (!raw) return;
  const ask = JSON.parse(raw) as Ask;
  if (ask.zap) {
    for (let i = 0; i < (ask.times ?? 1); i++) void zap(ask.zap).catch(() => undefined);
    return;
  }
  const until = Date.now() + ASK_WAIT_MS;
  const attempt = (): void => {
    const root = document.querySelector<HTMLElement>('[data-testid="mpv-player"]');
    const target = ask.ctl ? root?.querySelector<HTMLButtonElement>(`button[data-ctl="${ask.ctl}"]`) : root;
    if (!target || (target instanceof HTMLButtonElement && target.disabled)) {
      if (Date.now() < until) setTimeout(attempt, 30);
      return;
    }
    if (ask.ctl) target.click();
    else if (ask.key) target.dispatchEvent(new KeyboardEvent('keydown', { key: ask.key, code: ask.code ?? '', shiftKey: !!ask.shift, ctrlKey: !!ask.ctrl, altKey: !!ask.alt, bubbles: true, cancelable: true }));
  };
  attempt();
}
