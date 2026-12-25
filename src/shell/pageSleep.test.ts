import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { arriving, closePage, currentPlace, mustStay, noteTyping, picturesDue, restoreScroll } from './pageSleep';
import { noteImport, restoreBack } from './pageWake';

const invoke = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('@tauri-apps/api/core', () => ({ invoke, convertFileSrc: (path: string) => path }));

const hidden = (state: DocumentVisibilityState) => vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);

beforeEach(() => {
  sessionStorage.clear();
  document.body.innerHTML = '';
  window.history.replaceState(null, '', '/');
  hidden('hidden');
});
afterEach(() => vi.restoreAllMocks());

describe('page sleep', () => {
  it('lets a hidden, idle page close and keeps one that shows, plays or asks something', () => {
    expect(mustStay()).toBe(false);
    hidden('visible');
    expect(mustStay()).toBe(true);
    hidden('hidden');
    sessionStorage.setItem('player.resume', '{}');
    expect(mustStay()).toBe(true);
    sessionStorage.clear();
    document.body.innerHTML = '<div role="dialog"></div>';
    expect(mustStay()).toBe(true);
    document.body.innerHTML = '';
    window.history.replaceState(null, '', '/multiview');
    expect(mustStay()).toBe(true);
  });

  it('keeps a page with a half-typed field, but not for the words in a search field', () => {
    document.body.innerHTML = '<input value="http://list" /><input type="search" value="news" />';
    const [field, search] = document.querySelectorAll('input');
    field!.focus();
    expect(mustStay()).toBe(true);
    search!.focus();
    expect(mustStay()).toBe(false);
    // Typed in, then left with a click beside it.
    document.addEventListener('input', noteTyping, { capture: true, once: true });
    field!.dispatchEvent(new Event('input', { bubbles: true }));
    field!.blur();
    expect(mustStay()).toBe(true);
    field!.value = '';
    expect(mustStay()).toBe(false);
  });

  it('closes only once no notice is up', async () => {
    invoke.mockClear();
    document.body.innerHTML = '<li data-toast-id="undo"></li>';
    await closePage({ stay: () => false });
    expect(invoke).not.toHaveBeenCalled();
    document.body.innerHTML = '';
    await closePage({ stay: () => false });
    expect(invoke).toHaveBeenCalledWith('page_sleep', expect.objectContaining({ play: null }));
  });

  it('takes the notice of an import along instead of staying for it', async () => {
    invoke.mockClear();
    const failed = { sourceId: 'a', phase: 'error', done: 0, message: 'no' } as const;
    noteImport({ ...failed, phase: 'fetching' });
    noteImport(failed);
    document.body.innerHTML = '<li data-toast-id="import-a"></li>';
    await closePage({ stay: () => false });
    expect(invoke).toHaveBeenCalledWith('page_sleep', expect.objectContaining({ place: expect.objectContaining({ notices: [failed] }) as object }));
  });

  it('is still arriving while a placeholder is on screen, and waits for pictures that have not started', () => {
    const rect = (top: number) => ({ width: 10, height: 10, top, bottom: top + 10, left: 0, right: 10 }) as DOMRect;
    document.body.innerHTML = '<div class="skeleton-surface"></div>';
    const placeholder = vi.spyOn(document.body.firstElementChild!, 'getBoundingClientRect').mockReturnValue(rect(0));
    expect(arriving()).toBe(true);
    placeholder.mockReturnValue(rect(window.innerHeight + 50));
    expect(arriving()).toBe(false);
    // The one under a poster counts as its picture.
    document.body.innerHTML = '<div class="skeleton-surface" data-poster-placeholder></div><img>';
    for (const el of document.body.children) vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(rect(0));
    expect(arriving()).toBe(false);
    expect(picturesDue()).toBe(true);
    document.querySelector('img')!.setAttribute('src', 'data:,');
    vi.spyOn(document.querySelector('img')!, 'complete', 'get').mockReturnValue(true);
    expect(picturesDue()).toBe(false);
  });

  it('describes the place with its query, history state and session', () => {
    window.history.replaceState({ key: 'k1' }, '', '/s/a/live?q=x#h');
    sessionStorage.setItem('nav', '1');
    sessionStorage.setItem('tsrust.woken', '1');
    const place = currentPlace();
    expect(place).toMatchObject({ path: '/s/a/live?q=x#h', state: { key: 'k1' }, session: { nav: '1' } });
    expect(place.session).not.toHaveProperty('tsrust.woken');
  });

  it('gives Back its steps again, with the full window as a step of its own', () => {
    const before = window.history.length;
    sessionStorage.setItem('tsrust.sleepBack', JSON.stringify(['/dashboard', '/epg']));
    sessionStorage.setItem('player.adopt', JSON.stringify({ filled: true }));
    window.history.replaceState({ key: 'k', idx: 2, playerWindow: true }, '', '/s/a/live?q=x');
    restoreBack();
    expect(window.history.length).toBe(before + 3);
    expect(window.location.pathname + window.location.search).toBe('/s/a/live?q=x');
    expect(window.history.state).toMatchObject({ key: 'k', playerWindow: true });
    expect(sessionStorage.getItem('tsrust.sleepBack')).toBeNull();
  });

  it('scrolls a list back once it exists again', async () => {
    document.body.innerHTML = '<main><p></p><ul></ul></main>';
    document.querySelector('ul')!.scrollTop = 600;
    const { session } = currentPlace();
    document.body.innerHTML = '';
    for (const [k, v] of Object.entries(session)) sessionStorage.setItem(k, v);
    restoreScroll();
    await new Promise((r) => setTimeout(r, 40));
    document.body.innerHTML = '<main><p></p><ul></ul></main>';
    await vi.waitFor(() => expect(document.querySelector('ul')!.scrollTop).toBe(600));
    expect(sessionStorage.getItem('tsrust.sleepScroll')).toBeNull();
  });
});
