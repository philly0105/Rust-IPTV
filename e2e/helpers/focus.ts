import type { Page } from '@playwright/test';

/**
 * Goes through the page with Tab, up to `steps` presses, and says where the keyboard would get lost: a stop
 * outside the window or wholly under something else, and one that looks the same with the focus as without it.
 */
export async function lostFocus(page: Page, steps: number): Promise<string[]> {
  const out = new Set<string>();
  for (let i = 0; i < steps; i++) {
    await page.keyboard.press('Tab');
    // The page scrolls to the stop, and its mark appears, with the next frames.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const { faults, end } = await page.evaluate(() => {
      interface Stop {
        el: HTMLElement;
        name: string;
        look: string;
      }
      const w = window as unknown as { __stop?: Stop | undefined; __first?: HTMLElement | undefined };
      const found: string[] = [];
      /** What a focus mark is drawn with, on the control, in it and around it. */
      const look = (el: HTMLElement): string =>
        [el, ...[...el.querySelectorAll('*')].slice(0, 40), el.parentElement, el.parentElement?.parentElement]
          .map((n) => {
            if (!n) return '';
            const s = getComputedStyle(n);
            const after = getComputedStyle(n, '::after');
            return [s.outlineStyle, s.outlineWidth, s.outlineColor, s.boxShadow, s.backgroundColor, s.borderTopColor, s.opacity, after.boxShadow, after.outlineStyle].join(' ');
          })
          .join('|');
      const before = w.__stop;
      // Now that the focus has moved on, the last stop shows what it looks like without it.
      if (before?.el.isConnected && look(before.el) === before.look) found.push(`${before.name} looks the same with the focus`);
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body || el === w.__first) {
        w.__stop = undefined;
        return { faults: found, end: true };
      }
      w.__first ??= el;
      const name = `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.innerText ?? '').trim().replaceAll(/\s+/g, ' ').slice(0, 40)}" [${el.closest('[data-testid]')?.getAttribute('data-testid') ?? ''}]`;
      w.__stop = { el, name, look: look(el) };
      const r = el.getBoundingClientRect();
      if (r.bottom < 2 || r.top > innerHeight - 2 || r.right < 2 || r.left > innerWidth - 2) found.push(`${name} takes the focus out of the window`);
      else {
        const at = (x: number, y: number) => document.elementFromPoint(Math.min(innerWidth - 2, Math.max(1, x)), Math.min(innerHeight - 2, Math.max(1, y)));
        const mine = (hit: Element | null) => !!hit && (el.contains(hit) || !!hit.closest('label')?.contains(el));
        const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
        const hit = at(x, y);
        // Something lies over its middle, and it shows at neither end: a programme that began a while ago has
        // most of its cell under the guide's channel column, and its words in the part that shows.
        if (hit && !mine(hit) && !hit.contains(el) && ![r.left + 12, r.right - 12].some((end) => mine(at(end, y)))) {
          found.push(`${name} takes the focus under a ${hit.tagName.toLowerCase()} [${hit.closest('[data-testid]')?.getAttribute('data-testid') ?? ''}]`);
        }
      }
      return { faults: found, end: false };
    });
    faults.forEach((f) => out.add(f));
    if (end) break;
  }
  return [...out];
}
