import { cleanup, screen, within } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { queryClient } from '@/api/query';
import type { EpgProgram } from '@/api/types';
import { createRpcMock, installDomStubs, LIVE_REF, renderGuide, rule, settings } from '@/features/live/guide/test/harness';

import { ProgramActions } from './ProgramActions';

const rpcMock = vi.hoisted(() => ({ current: null as null | ReturnType<typeof import('@/features/live/guide/test/harness')['createRpcMock']> }));
vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<object>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  isDesktop: true,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/shell', async () => await import('../../live/test/fakes'));
vi.mock('@/features/player', async () => await import('../../live/test/fakes'));
vi.mock('@/features/player/remote', async () => await import('../../live/test/fakes'));

rpcMock.current = createRpcMock();
const rpc = rpcMock.current;

const REF = LIVE_REF('c1');
const NOW = Date.now();
const iso = (t: number) => new Date(t).toISOString();

beforeAll(installDomStubs);
afterEach(cleanup);

describe('ProgramActions props (00650d65: F-RECORD-SERIES-PROVIDER, Record series was offered for provider-guide programmes no rule can match)', () => {
  it('Record series shows for a guide programme only when it is from XMLTV, or a rule for it already exists', async () => {
    const run = async (title: string, fromProvider: boolean, hasRule: boolean) => {
      cleanup();
      queryClient.clear();
      rpc.reset();
      rpc.handlers['recordings.capabilities'] = () => ({ supported: true });
      rpc.handlers['settings.get'] = () => settings();
      rpc.handlers['reminders.list'] = () => [];
      rpc.handlers['recordings.list'] = () => [];
      rpc.handlers['recordings.rules'] = () => (hasRule ? [rule({ ref: REF, title })] : []);
      const program: EpgProgram = { channelId: 'ch', title, start: iso(NOW + 3_600_000), end: iso(NOW + 7_200_000), ...(fromProvider ? { fromProvider: true } : {}) };
      renderGuide(
        <div>
          <ProgramActions channelRef={REF} channelName="Channel 1" program={program} now={NOW} />
        </div>,
        queryClient,
      );
      await screen.findByTestId('program-record');
      if (!fromProvider || hasRule) expect(await screen.findByTestId('program-record-series')).toBeTruthy();
      else {
        await vi.waitFor(() => expect(rpc.of('recordings.rules').length).toBeGreaterThan(0));
        expect(screen.queryByTestId('program-record-series')).toBeNull();
      }
    };
    // The concrete case: tonight's news from the provider's own guide.
    await run('Evening News', true, false);
    await fc.assert(fc.asyncProperty(fc.stringMatching(/^[A-Z][a-z]{2,8}( [A-Z][a-z]{2,8}){0,2}$/), fc.boolean(), fc.boolean(), run), { numRuns: 25 });
  });
});

describe('ProgramActions without the series', () => {
  it('leaves Record series out where the card has no room for it, whatever else is offered', async () => {
    queryClient.clear();
    rpc.reset();
    rpc.handlers['recordings.capabilities'] = () => ({ supported: true });
    rpc.handlers['settings.get'] = () => settings();
    rpc.handlers['reminders.list'] = () => [];
    rpc.handlers['recordings.list'] = () => [];
    rpc.handlers['recordings.rules'] = () => [rule({ ref: REF, title: 'Evening News' })];
    const program: EpgProgram = { channelId: 'ch', title: 'Evening News', start: iso(NOW + 3_600_000), end: iso(NOW + 7_200_000) };
    const card = (series: boolean) => (
      <div data-testid={series ? 'with' : 'without'}>
        <ProgramActions channelRef={REF} channelName="Channel 1" program={program} now={NOW} series={series} />
      </div>
    );
    renderGuide(
      <>
        {card(true)}
        {card(false)}
      </>,
      queryClient,
    );
    expect(await within(screen.getByTestId('with')).findByTestId('program-record-series')).toBeTruthy();
    const without = within(screen.getByTestId('without'));
    expect(without.getByTestId('program-record')).toBeTruthy();
    expect(without.getByTestId('program-remind')).toBeTruthy();
    expect(without.queryByTestId('program-record-series')).toBeNull();
  });
});
