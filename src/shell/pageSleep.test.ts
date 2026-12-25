import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { currentPlace, mustStay, restoreScroll } from './pageSleep';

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

  it('describes the place with its query, history state and session', () => {
    window.history.replaceState({ key: 'k1' }, '', '/s/a/live?q=x#h');
    sessionStorage.setItem('nav', '1');
    sessionStorage.setItem('tsrust.woken', '1');
    const place = currentPlace();
    expect(place).toMatchObject({ path: '/s/a/live?q=x#h', state: { key: 'k1' }, session: { nav: '1' } });
    expect(place.session).not.toHaveProperty('tsrust.woken');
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
    expect(sessionStorage.length).toBe(0);
  });
});
