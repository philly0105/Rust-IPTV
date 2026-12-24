/**
 * Runs in every test file (vitest.config.ts). A timer that outlives the file's last test, such as the
 * one that ends `swallowDoubleClick`, can fire once jsdom is gone; it then throws "window is not
 * defined", which fails the whole run although every test passed. So what is still waiting when the
 * file ends is cancelled.
 */
import { afterAll } from 'vitest';

const waiting = new Set<NodeJS.Timeout>();

/** `real`, noting every timer it starts. A Proxy keeps its own properties (Node's `promisify.custom`). */
const noted = <T extends typeof setTimeout | typeof setInterval>(real: T): T =>
  new Proxy(real, {
    apply(target, self, args) {
      const timer = Reflect.apply(target, self, args) as NodeJS.Timeout;
      waiting.add(timer);
      return timer;
    },
  });
globalThis.setTimeout = noted(globalThis.setTimeout);
globalThis.setInterval = noted(globalThis.setInterval);

afterAll(() => {
  for (const timer of waiting) clearTimeout(timer);
  waiting.clear();
});
