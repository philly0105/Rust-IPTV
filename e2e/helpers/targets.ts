import type { Page } from '@playwright/test';

/** What a finger needs, in px: the app's own rule (TOUCH_TARGET in src/ui/Button.tsx). */
export const FINGER = 44;
/** What a mouse needs, in px (WCAG 2.2, 2.5.8). */
export const POINTER = 24;

/**
 * The page's controls that are easy to miss: a press at `min` px across or down around the middle meets
 * something else. Measured by what lies there, not by the box, so a band around a small button counts and a
 * neighbour that lies over one does not. Each is brought to the middle of the window first, clear of the
 * bars. A link inside a line of text is as tall as its line and is left out.
 */
export function smallTargets(page: Page, min: number): Promise<string[]> {
  return page.evaluate(async (need) => {
    const CONTROLS =
      'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], [role="slider"], [role="menuitem"], [role="option"]';
    const words = (el: Element) => (el.getAttribute('aria-label') ?? (el as HTMLElement).innerText ?? '').trim().replaceAll(/\s+/g, ' ').slice(0, 40);
    const inText = (el: Element) => getComputedStyle(el).display === 'inline' && [...(el.parentElement?.childNodes ?? [])].some((n) => n !== el && (n.textContent ?? '').trim() !== '');
    const found = new Set<string>();
    for (const el of document.querySelectorAll<HTMLElement>(CONTROLS)) {
      if (!el.isConnected || el.matches(':disabled, [aria-disabled="true"]') || el.closest('[inert]')) continue;
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || inText(el)) continue;
      const size = el.getBoundingClientRect();
      // Only for a screen reader.
      if (size.width < 2 || size.height < 2) continue;
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const box = el.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      const meets = (px: number, py: number): boolean => {
        const hit = document.elementFromPoint(px, py);
        if (!hit) return false;
        if (el.contains(hit)) return true;
        // A press on its label is a press on it.
        const label = hit.closest('label');
        return !!label && (label.contains(el) || label.control === el);
      };
      // Under a dialog, or on a card's far side: nothing to press right now.
      if (!meets(x, y)) continue;
      const reach = (dx: number, dy: number): number => {
        let n = 0;
        while (n < need && meets(x + dx * (n + 1), y + dy * (n + 1))) n++;
        return n;
      };
      const across = reach(-1, 0) + reach(1, 0) + 1;
      const down = reach(0, -1) + reach(0, 1) + 1;
      if (across >= need && down >= need) continue;
      const hook = el.getAttribute('data-testid') ?? el.closest('[data-testid]')?.getAttribute('data-testid') ?? '';
      found.add(`${el.tagName.toLowerCase()} "${words(el)}" [${hook}] is ${Math.min(across, need)} x ${Math.min(down, need)}, drawn ${Math.round(box.width)} x ${Math.round(box.height)}`);
      await new Promise((r) => requestAnimationFrame(r));
    }
    return [...found];
  }, min);
}
