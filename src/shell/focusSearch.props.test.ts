import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { focusSearchWhenReady } from './focusSearch';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('focusSearchWhenReady props (d07ef712: the poll threw once the document was gone)', () => {
  it('a poll still waiting for the field when the document goes stops quietly', () => {
    vi.useFakeTimers();
    const run = (pollsBefore: number, after: number, deadline: number | undefined) => {
      document.body.innerHTML = '';
      // No search field yet: it polls every 50 ms.
      focusSearchWhenReady(deadline === undefined ? {} : { deadline: Date.now() + deadline });
      vi.advanceTimersByTime(pollsBefore * 50);
      // A test file's jsdom is torn down under the timer.
      vi.stubGlobal('document', undefined);
      try {
        expect(() => vi.advanceTimersByTime(after)).not.toThrow();
        expect(() => focusSearchWhenReady({ deadline })).not.toThrow();
      } finally {
        vi.unstubAllGlobals();
        vi.clearAllTimers();
      }
    };
    // The concrete case: the file ends inside the 3 s window, one retry later.
    run(0, 50, undefined);
    fc.assert(fc.property(fc.nat(50), fc.integer({ min: 50, max: 3000 }), fc.option(fc.integer({ min: 100, max: 5000 }), { nil: undefined }), run));
  });
});
