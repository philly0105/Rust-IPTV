/**
 * In parental Ask mode the idle card named the last channel's programme (and its catch-up resume
 * point) for a moment before the lock list arrived, though that channel may be locked. While the lock
 * state loads it names neither.
 */
import { cleanup, render } from '@testing-library/react';
import fc from 'fast-check';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MINUTE } from '../lib/epgTime';
import { i18n, makeChannel, program } from '../test/harness';
import { StageIdle } from './StageIdle';

vi.mock('@/api/transport', () => ({ rpc: async () => undefined, rpcRaw: async () => undefined, isDesktop: false, RpcError: class RpcError extends Error {} }));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/shell', async () => await import('../test/fakes'));
vi.mock('@/features/player', async () => await import('../test/fakes'));

afterEach(cleanup);

const title = fc.stringMatching(/^[A-Z][a-z]{3,8} [A-Z][a-z]{3,8}$/);

describe('StageIdle while the lock list loads (property)', () => {
  it('names no programme and no resume point', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 50 }), title, fc.option(title, { nil: undefined }), fc.integer({ min: 1, max: 5000 }), (n, onNow, resume, at) => {
        const now = Date.now();
        render(
          <I18nextProvider i18n={i18n}>
            <StageIdle
              kind="live"
              now={now}
              last={{ channel: makeChannel(n), nowNext: { now: program(onNow, now - 10 * MINUTE, now + 50 * MINUTE) } }}
              {...(resume ? { resumeProgram: { title: resume, positionSeconds: at } } : {})}
              locksPending
            />
          </I18nextProvider>,
        );
        const html = document.body.innerHTML;
        expect(html, onNow).not.toContain(onNow);
        if (resume) expect(html, resume).not.toContain(resume);
        cleanup();
      }),
      { examples: [[2, 'Late Match', 'Early Match', 600]] },
    );
  });
});
