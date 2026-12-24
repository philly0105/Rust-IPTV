/**
 * The one dialog to record a channel: the programme that is on, every airing of it, or the channel for
 * a while; and what stopping a recording asks.
 */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '@/api/query';
import { RpcError } from '@/api/transport';
import type { EpgProgram, Recording } from '@/api/types';
import { createRpcMock, i18n, installDomStubs, LIVE_REF, renderGuide, rule, settings } from '@/features/live/guide/test/harness';
import library from '@/i18n/en/library.json';
import { useToastStore } from '@/ui';

import { useRecordDialogs, type RecordDialogs, type RecordTarget } from '../components/RecordDialog';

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
const ON_NOW: EpgProgram = { channelId: 'ch', title: 'Evening News', start: iso(NOW - 600_000), end: iso(NOW + 3_000_000) };
const CHANNEL: RecordTarget = { ref: REF, channelName: 'Channel 1' };

let page: RecordDialogs;
function Page() {
  page = useRecordDialogs(NOW);
  return <>{page.dialogs}</>;
}
async function ask(target: RecordTarget) {
  renderGuide(<Page />, queryClient);
  act(() => page.ask(target));
  const dialog = await screen.findByTestId('record-dialog');
  const choices = () => within(dialog).getAllByRole('radio');
  return {
    dialog,
    names: () => choices().map((c) => c.closest('label')!.textContent),
    chosen: () => choices().findIndex((c) => (c as HTMLInputElement).checked),
    choose: (i: number) => fireEvent.click(choices()[i]!),
    record: () => fireEvent.click(within(dialog).getByRole('button', { name: 'Record' })),
  };
}
const gone = () => waitFor(() => expect(screen.queryByTestId('record-dialog')).toBeNull());

beforeAll(() => {
  installDomStubs();
  i18n.addResourceBundle('en', 'library', library);
});
beforeEach(() => {
  queryClient.clear();
  rpc.reset();
  useToastStore.setState({ toasts: [] });
  rpc.handlers['recordings.capabilities'] = () => ({ supported: true });
  rpc.handlers['settings.get'] = () => settings();
  rpc.handlers['reminders.list'] = () => [];
  rpc.handlers['recordings.list'] = () => [];
  rpc.handlers['recordings.rules'] = () => [];
  rpc.handlers['recordings.schedule'] = (a) => ({ recording: { ...(a as object), id: 'new', status: 'recording', start: iso(NOW), end: iso(NOW), fileNames: [], bytes: 0 }, conflicts: [] });
});
afterEach(cleanup);

describe('recording a channel', () => {
  it('starts on the programme that is on, and offers every airing of it and the channel for a while', async () => {
    const d = await ask({ ...CHANNEL, program: ON_NOW });
    expect(within(d.dialog).getByRole('heading', { name: 'Record Channel 1' })).toBeTruthy();
    const names = d.names();
    expect(names).toHaveLength(6);
    expect(names[0]).toContain('Evening News');
    expect(names[1]).toContain('Every airing');
    expect(names.slice(2)).toEqual([expect.stringContaining('30 minutes'), expect.stringContaining('1 hour'), expect.stringContaining('2 hours'), expect.stringContaining('3 hours')]);
    expect(d.chosen()).toBe(0);
    d.record();
    await gone();
    expect(rpc.of('recordings.schedule')).toEqual([expect.objectContaining({ ref: REF, channelName: 'Channel 1', title: 'Evening News', start: ON_NOW.start, end: ON_NOW.end })]);
  });

  it('for a while, by its length', async () => {
    const d = await ask({ ...CHANNEL, program: ON_NOW });
    d.choose(4);
    d.record();
    await gone();
    expect(rpc.of('recordings.schedule')).toEqual([{ ref: REF, channelName: 'Channel 1', durationMinutes: 120 }]);
  });

  it('every airing makes a series; one that cannot be made says why and leaves the choice open', async () => {
    rpc.handlers['recordings.addRule'] = () => {
      throw new RpcError('conflict', 'rule exists');
    };
    const d = await ask({ ...CHANNEL, program: ON_NOW });
    d.choose(1);
    d.record();
    await waitFor(() => expect(useToastStore.getState().toasts.map((t) => t.title)).toContain('“Evening News” is already a series'));
    expect(screen.getByTestId('record-dialog')).toBeTruthy();
    rpc.handlers['recordings.addRule'] = (a) => rule({ ...(a as object), id: 'new', upcoming: 1 });
    d.record();
    await gone();
    expect(rpc.of('recordings.addRule').at(-1)).toEqual({ ref: REF, channelName: 'Channel 1', title: 'Evening News' });
    expect(rpc.of('recordings.schedule')).toEqual([]);
  });

  it('without a guide it is only for a while, an hour unless another length is chosen', async () => {
    const d = await ask(CHANNEL);
    expect(d.names()).toHaveLength(4);
    expect(d.names()[d.chosen()]).toContain('1 hour');
  });

  it("offers no series from the provider's own guide, which a series could never match", async () => {
    const d = await ask({ ...CHANNEL, program: { ...ON_NOW, fromProvider: true } });
    expect(d.names()).toHaveLength(5);
    expect(d.names().join()).not.toContain('Every airing');
  });

  it('a title that is a series already offers to remove it instead', async () => {
    rpc.handlers['recordings.rules'] = () => [rule({ title: 'Evening News' })];
    rpc.handlers['recordings.removeRule'] = () => null;
    const d = await ask({ ...CHANNEL, program: ON_NOW });
    fireEvent.click(await within(d.dialog).findByRole('button', { name: 'Remove series “Evening News”' }));
    expect(d.names().join()).not.toContain('Every airing');
    fireEvent.click(within(await screen.findByTestId('rule-remove-confirm')).getByTestId('rule-remove-ok'));
    await waitFor(() => expect(rpc.of('recordings.removeRule')).toHaveLength(1));
  });
});

describe('stopping a recording', () => {
  const recording = (status: Recording['status']): Recording => ({
    id: 'rec1',
    ref: REF,
    channelName: 'Channel 1',
    title: 'Evening News',
    kind: 'programme',
    start: ON_NOW.start,
    end: ON_NOW.end,
    paddingBeforeMinutes: 1,
    paddingAfterMinutes: 5,
    status,
    fileNames: [],
    bytes: 0,
  });

  it('asks first while it is writing, and cancels one that has not begun at once', async () => {
    rpc.handlers['recordings.cancel'] = () => null;
    renderGuide(<Page />, queryClient);
    act(() => page.stop(recording('scheduled')));
    await waitFor(() => expect(rpc.of('recordings.cancel')).toEqual([{ id: 'rec1' }]));
    expect(screen.queryByRole('dialog')).toBeNull();

    act(() => page.stop(recording('recording')));
    const confirm = await screen.findByTestId('stop-recording-confirm');
    expect(rpc.of('recordings.cancel')).toHaveLength(1);
    fireEvent.click(confirm);
    await waitFor(() => expect(rpc.of('recordings.cancel')).toHaveLength(2));
  });
});
