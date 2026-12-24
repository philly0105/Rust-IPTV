/** Round 3 fix lane live3 (2026-11-17): a channel's menu, and its name where there is little room. */

import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Channel, EpgProgram } from '@/api/types';

import { ChannelName } from '../components/ChannelLogo';
import { channelMenuHeader, useChannelMenuItems } from '../hooks/useChannelMenuItems';
import { HOUR, MINUTE } from '../lib/epgTime';
import { installDomStubs, makeChannel, program, renderAt, settings } from './harness';

const rpcMock = vi.hoisted(() => {
  const handlers: Record<string, (args: unknown) => unknown> = {};
  const call = async (cmd: string, args?: unknown) => {
    const h = handlers[cmd];
    if (!h) throw new Error(`unmocked rpc ${cmd}`);
    return h(args);
  };
  return { handlers, call };
});

vi.mock('@/api/transport', () => ({
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  isDesktop: false,
  RpcError: class RpcError extends Error {},
  proxiedUrl: (s: { url: string }) => s.url,
}));
vi.mock('@/api/events', () => ({
  onAppEvent: () => () => undefined,
  onAnyAppEvent: () => () => undefined,
}));
vi.mock('@/ui', async (orig) => ({ ...(await orig<object>()), ...(await import('./fakes')) }));
vi.mock('@/shell', async () => await import('./fakes'));
vi.mock('@/features/player', async () => await import('./fakes'));
vi.mock('@/features/player/remote', async () => await import('./fakes'));

beforeAll(installDomStubs);
beforeEach(() => {
  const h = rpcMock.handlers;
  for (const k of Object.keys(h)) delete h[k];
  h['sources.get'] = () => ({ id: 'src1', kind: 'm3u', name: 'Big 50k', epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } });
  h['sources.list'] = () => [h['sources.get']!({})];
  h['settings.get'] = () => settings();
  h['settings.update'] = () => settings();
});
afterEach(cleanup);

const now = Date.now();
const day: EpgProgram[] = [
  program('Morning Report', now - 30 * MINUTE, now + 30 * MINUTE),
  program('Afternoon Film', now + 30 * MINUTE, now + 2 * HOUR),
  program('Late Movie', now + 6 * HOUR, now + 7 * HOUR),
];

function MenuProbe({ channel, programme }: { channel: Channel; programme?: EpgProgram }) {
  const items = useChannelMenuItems(channel, { source: { id: 'src1', kind: 'm3u', m3u: undefined }, favorite: false, onPlay: () => undefined, onToggleFavorite: () => undefined, onMapGuide: () => undefined, programme, now });
  const header = channelMenuHeader(channel, channel.name, 'Now on');
  return (
    <div>
      <div data-testid="probe-header">
        {header.title}
        {header.media ? <span data-testid="probe-media" /> : null}
        {header.subtitle}
      </div>
      <ul>
        {items.map((i) => ('label' in i ? <li key={i.id}>{i.label}</li> : null))}
      </ul>
    </div>
  );
}

function menuOf(channel: Channel, programme?: EpgProgram) {
  renderAt('/', [{ path: '/', element: <MenuProbe channel={channel} programme={programme} /> }]);
  return [...screen.getAllByRole('listitem')].map((li) => li.textContent);
}

describe('the channel menu (v-live-03, v-guide-07)', () => {
  it("a provider's heading row offers Hide only, headed by its caption with no logo", () => {
    const heading = { ...makeChannel(5), name: '######## ALL CHANNELS ########' };
    expect(menuOf(heading)).toEqual(['Hide channel']);
    const header = screen.getByTestId('probe-header');
    expect(header.textContent).toBe('ALL CHANNELS');
    expect(screen.queryByTestId('probe-media')).toBeNull();
  });

  it('opened on a later programme, the play entry says it watches the channel', () => {
    const later = program('College GameDay', now + 2 * HOUR, now + 3 * HOUR);
    const labels = menuOf(makeChannel(5), later);
    expect(labels[0]).toBe('Watch channel');
    expect(labels).toContain('Add to favorites');
  });

  it('on the airing programme or the channel, it stays Play', () => {
    expect(menuOf(makeChannel(5), day[0])[0]).toBe('Play');
    cleanup();
    expect(menuOf(makeChannel(5))[0]).toBe('Play');
  });
});

describe('group names (w-realdata-13)', () => {
  it("draw the place's tag after the name, quiet, as channel rows do; readers hear the tag after the name too (w-a11y-03)", () => {
    renderAt('/', [{ path: '/', element: <ChannelName name="US| PRIME ᴿᴬᵂ ⁶⁰ᶠᵖˢ" className="truncate" /> }]);
    expect(screen.getByTestId('channel-name-tag').textContent).toBe('US');
    expect(screen.getByText('PRIME ᴿᴬᵂ ⁶⁰ᶠᵖˢ (US)').className).toContain('sr-only');
  });
});
