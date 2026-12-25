import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@/api/transport', () => ({ isDesktop: true }));

import { bindIdleMemory, IDLE_AFTER_MS, IDLE_AGAIN_MS } from './idleMemory';

/** What the shell was told since the last call. */
const told = () => (invoke.mock.calls.splice(0) as unknown as [string, { idle: boolean }][]).map(([cmd, args]) => `${cmd} ${args.idle}`);
const move = () => window.dispatchEvent(new Event('pointermove'));

let unbind: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  document.body.innerHTML = '';
  window.history.replaceState(null, '', '/');
  invoke.mockClear();
  unbind = bindIdleMemory();
});
afterEach(() => {
  unbind();
  vi.useRealTimers();
});

describe('idle memory', () => {
  it('says idle once nobody has touched the page for a while, again while that lasts, and stops at the first input', async () => {
    await vi.advanceTimersByTimeAsync(IDLE_AFTER_MS - 1000);
    move();
    await vi.advanceTimersByTimeAsync(IDLE_AFTER_MS - 1);
    expect(told()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(told()).toEqual(['page_idle true']);
    await vi.advanceTimersByTimeAsync(IDLE_AGAIN_MS);
    expect(told()).toEqual(['page_idle true']);
    move();
    move();
    await vi.advanceTimersByTimeAsync(IDLE_AFTER_MS - 1);
    expect(told()).toEqual(['page_idle false']);
    await vi.advanceTimersByTimeAsync(1);
    expect(told()).toEqual(['page_idle true']);
  });

  it('leaves the memory alone while something plays, also when it starts without input', async () => {
    sessionStorage.setItem('player.resume', '{}');
    await vi.advanceTimersByTimeAsync(IDLE_AFTER_MS * 3);
    expect(told()).toEqual([]);
    sessionStorage.clear();
    window.history.replaceState(null, '', '/multiview');
    await vi.advanceTimersByTimeAsync(IDLE_AFTER_MS * 2);
    expect(told()).toEqual([]);
    window.history.replaceState(null, '', '/');
    document.body.innerHTML = '<iframe title="Trailer"></iframe>';
    await vi.advanceTimersByTimeAsync(IDLE_AFTER_MS * 2);
    expect(told()).toEqual([]);
    document.body.innerHTML = '';
    await vi.advanceTimersByTimeAsync(IDLE_AFTER_MS);
    expect(told()).toEqual(['page_idle true']);
    sessionStorage.setItem('player.resume', '{}');
    await vi.advanceTimersByTimeAsync(IDLE_AGAIN_MS);
    expect(told()).toEqual(['page_idle false']);
  });
});
