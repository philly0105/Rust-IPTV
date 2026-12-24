import type { Page } from '@playwright/test';

import { LARGE_RATIO, TEXT_RATIO } from './contrast';

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Word {
  text: string;
  hook: string;
  /** Where it shows: all of it, or the parts nothing lies over. */
  boxes: Box[];
  /** Its colour, with what makes it see-through multiplied in. */
  fill: [number, number, number, number];
  large: boolean;
}

/**
 * The words on screen that are hard to read, against what is really behind them: a picture, a shade over it,
 * a running video. The window is captured as drawn and once more without its words, so this sees what axe
 * can only call incomplete, for the whole window at once. Words of a control that is off are left out, as
 * WCAG does, and so are those under a menu or an open card and those behind a dialog that has the page to itself.
 */
export async function faintWords(page: Page, decoder: Page): Promise<string[]> {
  const words = await page.evaluate((): Word[] => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const g = canvas.getContext('2d', { willReadFrequently: true })!;
    /** Any way CSS writes a colour, as four numbers. */
    const read = (color: string): [number, number, number, number] => {
      g.clearRect(0, 0, 1, 1);
      g.fillStyle = color;
      g.fillRect(0, 0, 1, 1);
      const [r, gr, b, a] = g.getImageData(0, 0, 1, 1).data;
      return [r!, gr!, b!, a! / 255];
    };
    const off = (el: Element) => !!el.closest(':disabled, [aria-disabled="true"]') || !!(el.closest('label')?.control as HTMLInputElement | null | undefined)?.disabled;
    /** Something that is drawn there, and not only a box that takes presses. */
    const drawn = (el: Element): boolean => {
      if (!el.checkVisibility({ opacityProperty: true })) return false;
      if (el.matches('img, video, canvas, iframe')) return true;
      const s = getComputedStyle(el);
      return s.backgroundImage !== 'none' || read(s.backgroundColor)[3] > 0;
    };
    /** Whether something else is drawn over `el` at that place. */
    const covered = (el: Element, x: number, y: number): boolean => {
      for (const over of document.elementsFromPoint(x, y)) {
        if (over === el || el.contains(over) || over.contains(el)) return false;
        if (drawn(over)) return true;
      }
      return false;
    };
    /** The page behind it is darkened and out of reach. What a dialog opens over itself comes after it in the document. */
    const modal = [...document.querySelectorAll('[aria-modal="true"]')].filter((d) => d.checkVisibility()).at(-1);
    const outOfReach = (el: Element) => !!modal && !modal.contains(el) && !(modal.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    // What takes no presses is told apart from what lies over it too. In the first of the app's layers an
    // important rule wins over the app's own. Gone before the next frame.
    const reachAll = document.createElement('style');
    reachAll.textContent = '@layer properties { * { pointer-events: auto !important; } }';
    document.head.append(reachAll);
    const out: Word[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      const text = (node.textContent ?? '').trim();
      if (!el || !text || el.closest('script, style, noscript, option, svg') || off(el) || outOfReach(el)) continue;
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const r = range.getBoundingClientRect();
      let [left, top, right, bottom] = [Math.max(0, r.left), Math.max(0, r.top), Math.min(innerWidth, r.right), Math.min(innerHeight, r.bottom)];
      let opacity = 1;
      // Only the part that shows: inside every box that clips it.
      for (let p: HTMLElement | null = el; p; p = p.parentElement) {
        const style = getComputedStyle(p);
        opacity *= Number(style.opacity);
        if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
        const c = p.getBoundingClientRect();
        // A row fades out at an end that hides more (ChipRow): a word half under it is on its way out.
        const fade = style.maskImage === 'none' ? 0 : parseFloat(style.scrollPaddingInlineStart) || 0;
        const past = Math.abs(p.scrollLeft) > 1;
        const more = p.scrollWidth - p.clientWidth - Math.abs(p.scrollLeft) > 1;
        const [atLeft, atRight] = style.direction === 'rtl' ? [more, past] : [past, more];
        [left, top, right, bottom] = [Math.max(left, c.left + (atLeft ? fade : 0)), Math.max(top, c.top), Math.min(right, c.right - (atRight ? fade : 0)), Math.min(bottom, c.bottom)];
      }
      if (right - left < 3 || bottom - top < 3) continue;
      const boxes: Box[] = [];
      const third = (right - left) / 3;
      for (let i = 0; i < 3; i++) {
        const from = left + i * third;
        if (covered(el, from + third / 2, (top + bottom) / 2)) continue;
        boxes.push({ x: Math.round(from), y: Math.round(top), width: Math.round(from + third) - Math.round(from), height: Math.round(bottom - top) });
      }
      if (boxes.length === 0) continue;
      const style = getComputedStyle(el);
      const fill = read(style.webkitTextFillColor || style.color);
      fill[3] *= opacity;
      const size = parseFloat(style.fontSize);
      out.push({
        text: text.slice(0, 40),
        hook: el.closest('[data-testid]')?.getAttribute('data-testid') ?? '',
        boxes,
        fill,
        large: size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700),
      });
    }
    reachAll.remove();
    return out;
  });
  const shoot = async () => (await page.screenshot({ animations: 'disabled', caret: 'hide', scale: 'css' })).toString('base64');
  const drawn = await shoot();
  const style = await page.addStyleTag({
    content: '*, *::before, *::after { color: transparent !important; -webkit-text-fill-color: transparent !important; transition: none !important; } ::placeholder { color: transparent !important; } svg { visibility: hidden !important; }',
  });
  const behind = await shoot();
  await style.evaluate((el) => (el as Element).remove());
  return decoder.evaluate(
    async ({ drawn, behind, words, text, large }) => {
      const pixels = async (png: string): Promise<ImageData> => {
        const img = new Image();
        img.src = `data:image/png;base64,${png}`;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const g = c.getContext('2d', { willReadFrequently: true })!;
        g.drawImage(img, 0, 0);
        return g.getImageData(0, 0, img.width, img.height);
      };
      const [a, b] = [await pixels(drawn), await pixels(behind)];
      const linear = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
      const light = (r: number, g: number, bl: number) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(bl);
      const out: string[] = [];
      for (const { text: said, hook, boxes, fill, large: big } of words) {
        const [fr, fg, fb, fa] = fill;
        const ratios: number[] = [];
        for (const box of boxes) {
          for (let y = box.y; y < Math.min(b.height, box.y + box.height); y++) {
            for (let x = box.x; x < Math.min(b.width, box.x + box.width); x++) {
              const i = (y * b.width + x) * 4;
              const [r, g, bl] = [b.data[i]!, b.data[i + 1]!, b.data[i + 2]!];
              // Where the ink is: the picture changed with the words gone.
              if (Math.max(Math.abs(a.data[i]! - r), Math.abs(a.data[i + 1]! - g), Math.abs(a.data[i + 2]! - bl)) < 4) continue;
              const over = light(fr * fa + r * (1 - fa), fg * fa + g * (1 - fa), fb * fa + bl * (1 - fa));
              const under = light(r, g, bl);
              ratios.push((Math.max(over, under) + 0.05) / (Math.min(over, under) + 0.05));
            }
          }
        }
        // Covered by something, or out of sight.
        if (ratios.length < 4) continue;
        ratios.sort((p, q) => p - q);
        // What nine in ten of its pixels reach: the weak places count, a few edge pixels do not.
        const ratio = ratios[Math.floor(ratios.length * 0.1)]!;
        const need = big ? large : text;
        if (ratio < need) out.push(`"${said}" [${hook}] is read at ${ratio.toFixed(2)} to 1, and needs ${need}`);
      }
      return out;
    },
    { drawn, behind, words, text: TEXT_RATIO, large: LARGE_RATIO },
  );
}
