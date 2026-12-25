import i18next from 'i18next';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PlayerSource } from '@/api/types';

import { nativeBar, noteControls, runAsk } from './nativeBar';
import { usePlayerStore } from './store';

vi.mock('@/api/transport', async (load) => ({ ...(await load<object>()), rpc: vi.fn(async () => []) }));

const I18N = join(__dirname, '../../i18n');
const LANGUAGES = readdirSync(I18N).filter((d) => statSync(join(I18N, d)).isDirectory() && d !== 'test');
const film = { url: 'http://h/1.mkv', kind: 'direct', title: 'Film', isLive: false, isRadio: false } as PlayerSource;
const player = usePlayerStore.getState();

beforeEach(async () => {
  sessionStorage.clear();
  document.body.innerHTML = '';
  usePlayerStore.setState({ source: film });
  const ns = ['player', 'common', 'vod'];
  await i18next.init({ lng: 'en', fallbackLng: 'en', ns, resources: Object.fromEntries(LANGUAGES.map((l) => [l, Object.fromEntries(ns.map((n) => [n, JSON.parse(readFileSync(join(I18N, l, `${n}.json`), 'utf8')) as object]))])) });
});
afterEach(() => usePlayerStore.setState(player, true));

const page = (html: string): void => {
  document.body.innerHTML = `<div data-testid="mpv-player" data-cinema="solid" data-chrome="shown">${html}</div>`;
};

describe('the native bar', () => {
  it.each(LANGUAGES)('leaves room for the numbers in %s', async (lang) => {
    await i18next.changeLanguage(lang);
    const { labels } = await nativeBar(film);
    expect(labels['hoursMinutesLeft']).toMatch(/\{h\}.*\{m\}/);
    expect(labels['hoursLeft']).toContain('{h}');
    expect(labels['minutesLeft']).toContain('{m}');
    expect(labels['timeLeft']).toContain('{time}');
    expect(labels['volumePercent']).toContain('{percent}');
  });

  it('has the controls and words the page showed last, also once they are hidden', async () => {
    page('<h2 data-testid="player-title">Film (2020)</h2><button data-ctl="mylist" aria-label="My List" aria-pressed="true"></button><button data-ctl="next" disabled>Next</button>');
    noteControls();
    document.querySelector('[data-testid]')!.setAttribute('data-chrome', 'hidden');
    document.querySelectorAll('button').forEach((b) => b.remove());
    noteControls();
    const bar = await nativeBar(film);
    expect(bar.title).toBe('Film (2020)');
    expect(bar.controls).toEqual([
      { id: 'mylist', label: 'My List', on: true },
      { id: 'next', label: 'Next', disabled: true },
    ]);
  });
});

describe('what was pressed before the page opened', () => {
  it('is pressed once its control is there', async () => {
    sessionStorage.setItem('player.ask', JSON.stringify({ ctl: 'sound' }));
    runAsk();
    const pressed = vi.fn();
    page('<button data-ctl="sound"></button>');
    document.querySelector('button')!.addEventListener('click', pressed);
    await vi.waitFor(() => expect(pressed).toHaveBeenCalledOnce());
    expect(sessionStorage.getItem('player.ask')).toBeNull();
  });

  it('or typed again', () => {
    page('');
    const typed = vi.fn();
    document.addEventListener('keydown', typed, { once: true });
    sessionStorage.setItem('player.ask', JSON.stringify({ key: 'k', code: 'KeyK', ctrl: true }));
    runAsk();
    expect(typed.mock.calls[0]![0]).toMatchObject({ key: 'k', ctrlKey: true });
  });
});
