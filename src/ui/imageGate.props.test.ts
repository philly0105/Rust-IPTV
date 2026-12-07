import { fireEvent } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { WEB_IMAGE_ROUTE } from '@/api/images';

import { gateImage, resetImageGate, SLOT_TIMEOUT_MS } from './imageGate';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetImageGate();
});

const cacheUrl = (n: number) => `${WEB_IMAGE_ROUTE}?url=${encodeURIComponent(`http://cdn.example/${n}.jpg`)}`;

type Op = { kind: 'timeout' } | { kind: 'hide'; i: number } | { kind: 'load'; i: number };

describe('gateImage props (4935cae7: a parked poster kept its request after its row unmounted)', () => {
  it('a cancelled picture that has not loaded holds no request, whether it ran, waited or was parked', () => {
    let report: IntersectionObserverCallback = () => undefined;
    class ReportingIO {
      constructor(cb: IntersectionObserverCallback) {
        report = cb;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('IntersectionObserver', ReportingIO);
    vi.useFakeTimers();
    vi.spyOn(performance, 'now').mockReturnValue(1000);

    const run = (count: number, ops: Op[], cancelOrder: number[]) => {
      resetImageGate();
      const els = Array.from({ length: count }, () => document.createElement('img'));
      const cancels = els.map((el, i) => gateImage(el, cacheUrl(i)));
      const loadedEls = new Set<number>();
      for (const op of ops) {
        if (op.kind === 'timeout') vi.advanceTimersByTime(SLOT_TIMEOUT_MS);
        else if (op.i < count && op.kind === 'hide') report([{ target: els[op.i]!, isIntersecting: false } as unknown as IntersectionObserverEntry], {} as IntersectionObserver);
        else if (op.i < count && op.kind === 'load' && els[op.i]!.hasAttribute('src')) {
          fireEvent.load(els[op.i]!);
          loadedEls.add(op.i);
        }
      }
      for (const i of cancelOrder) {
        if (i >= count) continue;
        cancels[i]!();
        if (!loadedEls.has(i)) expect(els[i]!.hasAttribute('src'), `picture ${i}`).toBe(false);
      }
    };
    // The concrete cases: five pictures whose first slot timed out; one parked out of view.
    run(5, [{ kind: 'timeout' }], [0]);
    run(1, [{ kind: 'hide', i: 0 }], [0]);
    const op: fc.Arbitrary<Op> = fc.oneof(
      fc.constant({ kind: 'timeout' as const }),
      fc.record({ kind: fc.constant('hide' as const), i: fc.nat(11) }),
      fc.record({ kind: fc.constant('load' as const), i: fc.nat(11) }),
    );
    fc.assert(fc.property(fc.integer({ min: 1, max: 12 }), fc.array(op, { maxLength: 8 }), fc.uniqueArray(fc.nat(11), { maxLength: 12 }), run));
  });
});
