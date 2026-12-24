import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import '@/i18n';

import { DEFAULT_SETTINGS, type Settings } from '@/api/types';

const rpcMock = vi.fn(async (name: string, _args?: unknown): Promise<unknown> => {
  if (name === 'settings.get') return { ...DEFAULT_SETTINGS, player: 'vlc' };
  if (name === 'player.openExternal') return { pid: 7 };
  if (name === 'player.stopExternal') return { stopped: true };
  return undefined;
});
vi.mock('@/api/transport', () => ({
  rpc: (name: string, args?: unknown) => rpcMock(name, args),
  isDesktop: true,
  proxiedUrl: (s: { url: string }) => s.url,
}));
const eventHandlers = new Map<string, (payload: unknown) => void>();
vi.mock('@/api/events', () => ({
  onAppEvent: (type: string, handler: (payload: unknown) => void) => {
    eventHandlers.set(type, handler);
    return () => undefined;
  },
}));

const { usePlayerStore, setSettingsCache, __resetPlayerForTests } = await import('../store');
const { useMediaStore } = await import('../media');
const { ExternalPlaybackFooter } = await import('./ExternalPlaybackFooter');
const { bindExternalEvents } = await import('../external');
const { useToastStore } = await import('@/ui/Toast');

/** Lets pending promise callbacks run. */
const flush = () => act(async () => {
  await new Promise((r) => setTimeout(r, 0));
});

const source = { url: 'http://h/live/1.ts', kind: 'direct' as const, title: 'Arena Sport 1', isLive: true, isRadio: false };

beforeEach(() => {
  __resetPlayerForTests();
  rpcMock.mockClear();
  setSettingsCache({ ...DEFAULT_SETTINGS, player: 'vlc' });
});
afterEach(() => {
  cleanup();
  __resetPlayerForTests();
  useMediaStore.setState({ externalRuns: [] });
});

/** The core's answer to the next launch: it found no VLC. */
function vlcMissing(): void {
  rpcMock.mockImplementationOnce(async (name: string) => {
    if (name !== 'player.openExternal') throw new Error(`unexpected ${name}`);
    throw new Error('VLC was not found. Install it or set its path in Settings > Players.');
  });
}
const launches = () => rpcMock.mock.calls.filter(([name]) => name === 'player.openExternal').map(([, args]) => args);

describe('a player that does not start', () => {
  const failOnce = async (): Promise<void> => {
    vlcMissing();
    await act(() => usePlayerStore.getState().play(source, { mode: 'external' }));
  };

  it('says so with what is missing, asks again with one press and has the way to its settings', async () => {
    render(
      <MemoryRouter>
        <ExternalPlaybackFooter />
      </MemoryRouter>,
    );
    await failOnce();
    const told = screen.getByRole('alert');
    for (const words of ['Arena Sport 1', 'The external player did not start', 'VLC was not found. Install it or set its path in Settings > Players.']) expect(told.textContent).toContain(words);
    expect(screen.getByRole('link', { name: 'Settings: External players' }).getAttribute('href')).toBe('/settings/players');
    // Nothing runs that could be stopped.
    expect(screen.queryByRole('button', { name: 'Stop VLC' })).toBeNull();

    const again = screen.getByRole('button', { name: 'Try again' });
    again.focus();
    let opened: () => void = () => undefined;
    rpcMock.mockImplementationOnce(() => new Promise((resolve) => (opened = () => resolve({ pid: 7 }))));
    fireEvent.click(again);
    await flush();
    expect(launches()).toHaveLength(2);
    expect(launches()[1]).toEqual({ player: 'vlc', source });
    expect(screen.getByRole('status').textContent).toContain('Opening in VLC');
    // The keyboard keeps its place while the player opens.
    expect(document.activeElement).toBe(again);
    opened();
    await flush();
    expect(screen.getByRole('status').textContent).toContain('Playing in VLC');
  });

  it('says so also where the bar is turned off, and is done with once dismissed', async () => {
    act(() => setSettingsCache({ ...DEFAULT_SETTINGS, player: 'vlc', showExternalBar: false } as Settings));
    const { container } = render(<ExternalPlaybackFooter />);
    await failOnce();
    expect(screen.getByRole('alert').textContent).toContain('VLC was not found');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(container.innerHTML).toBe('');
    expect(usePlayerStore.getState()).toMatchObject({ source: undefined, mode: 'inline', status: 'idle' });
  });

  it('is told before the one still playing, which comes back once it is dismissed', async () => {
    act(() => useMediaStore.setState({ externalRuns: [{ player: 'mpv', title: 'Harbor Lights', pid: 3, startedAt: 1 }] }));
    render(<ExternalPlaybackFooter />);
    expect(screen.getByRole('status').textContent).toContain('Harbor Lights');
    await failOnce();
    expect(screen.getByRole('alert').textContent).toContain('Arena Sport 1');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.getByRole('status').textContent).toContain('Harbor Lights');
  });
});

describe('external playback footer', () => {
  beforeEach(() => {
    act(() => {
      usePlayerStore.setState({ source, mode: 'external', externalPlayer: 'vlc', status: 'playing' });
      useMediaStore.setState({ externalRuns: [{ player: 'vlc', title: source.title, pid: 7, startedAt: 1 }] });
    });
  });

  it('shows by default', () => {
    render(<ExternalPlaybackFooter />);
    expect(screen.getByText('Playing in VLC')).toBeTruthy();
  });

  it('opens it again in the same player, for one whose window was closed on it', async () => {
    render(<ExternalPlaybackFooter />);
    fireEvent.click(screen.getByRole('button', { name: 'Reopen in VLC' }));
    await flush();
    expect(launches()).toEqual([{ player: 'vlc', source }]);
    expect(screen.getByText('Playing in VLC')).toBeTruthy();
  });

  it('has nothing to reopen for a player opened beside the built-in one', () => {
    act(() => usePlayerStore.setState({ mode: 'inline' }));
    render(<ExternalPlaybackFooter />);
    expect(screen.getByRole('button', { name: 'Stop VLC' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reopen in VLC' })).toBeNull();
  });

  it('hides when settings.showExternalBar is false', () => {
    act(() => setSettingsCache({ ...DEFAULT_SETTINGS, showExternalBar: false } as Settings));
    render(<ExternalPlaybackFooter />);
    expect(screen.queryByText('Playing in VLC')).toBeNull();
  });

  it('Stop closes the external player before ending the session', async () => {
    const order: string[] = [];
    rpcMock.mockImplementationOnce(async (name: string) => {
      order.push(`${name}:${usePlayerStore.getState().source ? 'session' : 'none'}`);
      return { stopped: true };
    });
    render(<ExternalPlaybackFooter />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop VLC' }));
    await flush();
    expect(order).toEqual(['player.stopExternal:session']);
    expect(usePlayerStore.getState().source).toBeUndefined();
    expect(usePlayerStore.getState().mode).toBe('inline');
  });

  it('Stop is a keyboard-reachable button that works with Enter', async () => {
    render(<ExternalPlaybackFooter />);
    const stop = screen.getByRole('button', { name: 'Stop VLC' });
    stop.focus();
    expect(document.activeElement).toBe(stop);
    // Native buttons turn Enter/Space into click; jsdom does not, so dispatch the click it would.
    fireEvent.keyDown(stop, { key: 'Enter' });
    fireEvent.click(stop);
    await flush();
    expect(rpcMock).toHaveBeenCalledWith('player.stopExternal', undefined);
  });

  it('a failed close shows a toast and still ends the session', async () => {
    useToastStore.setState({ toasts: [] });
    rpcMock.mockImplementationOnce(async () => {
      throw new Error('access denied');
    });
    render(<ExternalPlaybackFooter />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop VLC' }));
    await flush();
    expect(usePlayerStore.getState().source).toBeUndefined();
    const last = useToastStore.getState().toasts.at(-1);
    expect(last).toMatchObject({ title: 'VLC did not close', variant: 'error' });
    expect(last?.description).toContain('access denied');
  });
});

describe('player.external events', () => {
  const emit = (payload: unknown) => act(() => eventHandlers.get('player.external')?.(payload));

  beforeEach(() => {
    bindExternalEvents();
    act(() => {
      usePlayerStore.setState({ source, mode: 'external', status: 'playing' });
      useMediaStore.setState({ externalRuns: [{ player: 'vlc', title: source.title, pid: 7, startedAt: 1 }] });
    });
  });

  it('the last process exiting ends the session without another stop request', () => {
    emit({ state: 'exited', player: 'vlc', title: source.title, pid: 7, exitCode: 0 });
    expect(useMediaStore.getState().externalRuns).toEqual([]);
    expect(usePlayerStore.getState().source).toBeUndefined();
    expect(rpcMock).not.toHaveBeenCalledWith('player.stopExternal', undefined);
  });

  it('the previous player closing during a new launch keeps the new session', () => {
    act(() => usePlayerStore.setState({ status: 'loading' }));
    emit({ state: 'exited', player: 'vlc', title: source.title, pid: 7, exitCode: 0 });
    expect(usePlayerStore.getState().source).toBe(source);
  });
});
