/**
 * The buttons of a channel in "Where to watch" name it to screen readers as the page's messages do, cleaned
 * ("ESPN HD (US)"), never by the provider's raw name, "US| ESPN HD".
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import fc from 'fast-check';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { CATEGORY_TAGS, plainChannelName } from '@/lib/channelName';

vi.mock('@/api/transport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/transport')>()),
  rpc: async () => undefined,
  rpcRaw: async () => undefined,
  isDesktop: false,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));

const h = await import('../test/harness');
const { StreamList } = await import('./StreamList');
type Ctx = Parameters<typeof StreamList>[0]['ctx'];

beforeAll(h.installDomStubs);
afterEach(cleanup);

/** A provider's name: a two-letter place code, a pipe, and the station ("US| ESPN HD"). */
const providerName = fc
  .tuple(
    fc.stringMatching(/^[A-Z]{2}$/).filter((c) => !CATEGORY_TAGS.has(c)),
    fc.constantFrom('| ', '|', ' | '),
    fc.array(fc.stringMatching(/^[A-Z][A-Za-z]{1,6}$/), { minLength: 1, maxLength: 3 }).map((w) => w.join(' ')),
  )
  .map(([code, sep, name]) => `${code}${sep}${name}`);

const ctx = (strip: boolean): Ctx => ({
  now: Date.now(),
  strip,
  multiSource: false,
  canRecord: false,
  remindersOn: false,
  qualityFiltered: false,
  streamsFailed: false,
  playing: null,
  started: null,
  nameOf: (m) => plainChannelName(m.channel.name, strip),
  isRecording: () => false,
  reminderFor: () => undefined,
  watch: async () => undefined,
  replay: async () => undefined,
  record: async () => false,
  remind: async () => undefined,
});

function show(raw: string, strip: boolean, final: boolean) {
  const ch = h.channel('8', raw, final ? { archive: { enabled: true, durationHours: 72 } } : {});
  const game = final ? h.finalGame('1') : h.liveGame('1');
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nextProvider i18n={h.i18n}>
        <MemoryRouter>
          <StreamList game={game} title="Boston Celtics at New York Knicks" streams={[h.match(ch)]} loading={false} ctx={ctx(strip)} playing={false} />
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

describe('the channels of a game (property)', () => {
  it('name the channel the cleaned way in Watch and Watch again', () => {
    fc.assert(
      fc.property(providerName, fc.boolean(), fc.boolean(), (raw, strip, final) => {
        show(raw, strip, final);
        const plain = plainChannelName(raw, strip);
        const label = screen.getByTestId(final ? 'sports-replay' : 'sports-watch').getAttribute('aria-label');
        expect(label, `${raw}, strip ${strip}`).toBe(final ? `Watch again: Boston Celtics at New York Knicks on ${plain}` : `Watch Boston Celtics at New York Knicks on ${plain}`);
        cleanup();
      }),
      { examples: [['US| ESPN HD', false, false]] },
    );
  });
});
