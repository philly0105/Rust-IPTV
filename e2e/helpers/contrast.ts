import type { ElementHandle, Locator, Page } from '@playwright/test';

// Contrast as a person sees it: the page is captured twice, once as drawn and once with the
// measured text (or mark) made invisible, so the second capture holds exactly the pixels behind
// it, whether they are a flat fill, a gradient, a shade over artwork or a text shadow. The pixels
// that differ between the two are where the ink lies, and the ratio is taken there.

/** WCAG's thresholds: body text, then large text (24px, or 18.66px bold) and marks. */
export const TEXT_RATIO = 4.5;
export const LARGE_RATIO = 3;

export type InkKind = 'text' | 'mark-after' | 'mark';

export interface InkReading {
  /** What was measured, as the caller named it. */
  probe: string;
  /** The first words of the text, or the mark's hook. */
  text: string;
  /** The ratio the probe needs. */
  need: number;
  /** The ratio that nine in ten of the ink's pixels reach: the weak places count, a few edge pixels do not. */
  ratio: number;
  /** The weakest pixel, for the report. */
  min: number;
  /** Ink pixels measured; 0 means the ink was not visible at all. */
  pixels: number;
  /** What lies over the middle of the text, when something else does (a bar, a panel). */
  under?: string;
}

interface InkStyle {
  text: string;
  fill: [number, number, number, number];
  stroke: [number, number, number, number] | null;
  clipText: boolean;
  large: boolean;
  box: { x: number; y: number; width: number; height: number };
  under: string | null;
}

const STYLE_ID = 'e2e-ink-probe';
const STYLE = `
[data-ink-probe] svg { visibility: hidden !important; }
[data-ink-off], [data-ink-off] * {
  color: transparent !important;
  -webkit-text-fill-color: transparent !important;
  -webkit-text-stroke-color: transparent !important;
  caret-color: transparent !important;
}
[data-ink-off][data-ink-clip], [data-ink-off] [data-ink-clip] { background: none !important; }
[data-ink-mark-after]::after { visibility: hidden !important; }
[data-ink-mark] { visibility: hidden !important; }
`;

/**
 * A blank page in the same browser that turns captures into pixels. The page under test comes back in front
 * of it: a page behind another one is drawn only now and then, and took four seconds longer to come to rest.
 */
export async function openDecoder(page: Page): Promise<Page> {
  const decoder = await page.context().newPage();
  await decoder.setContent('<canvas id="c"></canvas>');
  await page.bringToFront();
  return decoder;
}

async function ensureStyle(page: Page): Promise<void> {
  await page.evaluate(
    ([id, css]) => {
      if (document.getElementById(id)) return;
      const s = document.createElement('style');
      s.id = id;
      s.textContent = css;
      document.head.appendChild(s);
    },
    [STYLE_ID, STYLE] as const,
  );
}

function readStyle(el: ElementHandle<Node>, kind: InkKind): Promise<InkStyle | null> {
  return el.evaluate((n, k) => {
    const node = n as Element;
    const rgba = (value: string): [number, number, number, number] | null => {
      const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)/.exec(value);
      if (!m) return null;
      const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
      return [Number(m[1]), Number(m[2]), Number(m[3]), a];
    };
    const target = node;
    if (!target.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null;
    const pseudo = k === 'mark-after' ? '::after' : null;
    const cs = getComputedStyle(target, pseudo);
    if (pseudo && (cs.content === 'none' || cs.display === 'none' || cs.visibility === 'hidden')) return null;
    const r = target.getBoundingClientRect();
    // The pseudo-element's box is not exposed: the host's box plus a margin holds an underline or a bar.
    const pad = pseudo ? 12 : 2;
    let left = Math.max(0, r.left - pad);
    let top = Math.max(0, r.top - pad);
    let right = Math.min(innerWidth, r.right + pad);
    let bottom = Math.min(innerHeight, r.bottom + pad);
    // Only the part a person can see: inside every box that clips it (a row's track, the page).
    for (let p = target.parentElement; p && right > left && bottom > top; p = p.parentElement) {
      const style = getComputedStyle(p);
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
      const c = p.getBoundingClientRect();
      left = Math.max(left, c.left);
      top = Math.max(top, c.top);
      right = Math.min(right, c.right);
      bottom = Math.min(bottom, c.bottom);
    }
    if (right - left < 2 || bottom - top < 2) return null;
    let opacity = 1;
    for (let p: Element | null = target; p; p = p.parentElement) opacity *= Number(getComputedStyle(p).opacity);
    const fill = rgba(cs.webkitTextFillColor || cs.color) ?? [0, 0, 0, 0];
    fill[3] *= opacity;
    const strokeWidth = parseFloat(cs.webkitTextStrokeWidth || '0');
    const strokeColor = strokeWidth >= 0.5 ? rgba(cs.webkitTextStrokeColor) : null;
    if (strokeColor) strokeColor[3] *= opacity;
    const fs = parseFloat(cs.fontSize);
    const fw = Number(cs.fontWeight);
    // Something else over the middle of it (a bar, a panel), for the report: the pixels decide.
    const cx = (Math.max(r.left, 0) + Math.min(r.right, innerWidth)) / 2;
    const cy = (Math.max(r.top, 0) + Math.min(r.bottom, innerHeight)) / 2;
    const hit = document.elementFromPoint(cx, cy);
    const over = !pseudo && k === 'text' && !!hit && hit !== target && !target.contains(hit) && !hit.contains(target);
    const under = over && hit ? `${hit.tagName.toLowerCase()}${hit.getAttribute('data-svc') ? `[data-svc=${hit.getAttribute('data-svc')}]` : ''}` : null;
    return {
      text: ((target.textContent ?? '').trim() || target.getAttribute('data-svc') || target.tagName.toLowerCase()).slice(0, 32),
      fill,
      stroke: strokeColor && strokeColor[3] > 0 ? strokeColor : null,
      clipText: cs.backgroundClip === 'text' || (cs as unknown as { webkitBackgroundClip?: string }).webkitBackgroundClip === 'text',
      large: fs >= 24 || (fs >= 18.66 && fw >= 700),
      box: { x: left, y: top, width: right - left, height: bottom - top },
      under,
    };
  }, kind);
}

/**
 * Measures one text element (or, for `mark-after`, its `::after`; for `mark`, the element itself
 * as a shape) against the pixels behind it. Returns null when it is not on show: hidden or out of
 * the window. Parts covered by something drawn over it change no pixel, so they are not counted.
 */
export async function measureInk(page: Page, decoder: Page, el: ElementHandle<Node>, probe: string, kind: InkKind = 'text'): Promise<InkReading | null> {
  await ensureStyle(page);
  const style = await readStyle(el, kind);
  if (!style) return null;
  const on = kind === 'text' ? 'data-ink-off' : kind === 'mark-after' ? 'data-ink-mark-after' : 'data-ink-mark';
  await el.evaluate((node, clip) => {
    (node as Element).setAttribute('data-ink-probe', '');
    if (clip) (node as Element).setAttribute('data-ink-clip', '');
  }, style.clipText);
  try {
    const drawn = await page.screenshot({ clip: style.box, animations: 'disabled', caret: 'hide' });
    await el.evaluate((node, attr) => (node as Element).setAttribute(attr, ''), on);
    const behind = await page.screenshot({ clip: style.box, animations: 'disabled', caret: 'hide' });
    const need = kind === 'text' && !style.large ? TEXT_RATIO : LARGE_RATIO;
    // A solid text colour is composed over each pixel behind it, so anti-aliased edges read as the
    // full colour would. A mark's colour is read where it changed the picture most (a pixel it
    // covers fully) and composed the same way over the pixels its body covers, its glow and soft
    // edge left out. Gradient-clipped text is read from the capture
    // itself, on the pixels it changed by at least half as much as its strongest.
    const mode = kind !== 'text' ? 'mark' : style.clipText ? 'clip' : 'solid';
    const stats = await decoder.evaluate(
      async ({ a, b, fill, stroke, how }) => {
        const decode = async (b64: string) => {
          const img = new Image();
          img.src = `data:image/png;base64,${b64}`;
          await img.decode();
          const c = document.getElementById('c') as HTMLCanvasElement;
          c.width = img.width;
          c.height = img.height;
          const g = c.getContext('2d', { willReadFrequently: true })!;
          g.drawImage(img, 0, 0);
          return g.getImageData(0, 0, img.width, img.height).data;
        };
        const da = await decode(a);
        const db = await decode(b);
        const lin = (v: number) => {
          const s = v / 255;
          return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        };
        const lum = (r: number, g: number, bl: number) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(bl);
        const ratio = (x: number, y: number) => (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
        const over = (c: number[], r: number, g: number, bl: number) => lum(c[0]! * c[3]! + r * (1 - c[3]!), c[1]! * c[3]! + g * (1 - c[3]!), c[2]! * c[3]! + bl * (1 - c[3]!));
        const deltas: number[] = [];
        const idx: number[] = [];
        let maxDelta = 0;
        for (let i = 0; i < da.length; i += 4) {
          const d = Math.max(Math.abs(da[i]! - db[i]!), Math.abs(da[i + 1]! - db[i + 1]!), Math.abs(da[i + 2]! - db[i + 2]!));
          if (d < 4) continue;
          deltas.push(d);
          idx.push(i);
          if (d > maxDelta) maxDelta = d;
        }
        let mark = [0, 0, 0, 1];
        for (let k = 0; k < idx.length; k++) {
          if (deltas[k] !== maxDelta) continue;
          const i = idx[k]!;
          mark = [da[i]!, da[i + 1]!, da[i + 2]!, 1];
          break;
        }
        const out: number[] = [];
        for (let k = 0; k < idx.length; k++) {
          const i = idx[k]!;
          const back = lum(db[i]!, db[i + 1]!, db[i + 2]!);
          if (how === 'mark') {
            // The mark's own body, not the soft edge or glow around it.
            if (deltas[k]! >= maxDelta * 0.5) out.push(ratio(over(mark, db[i]!, db[i + 1]!, db[i + 2]!), back));
          } else if (how === 'solid') {
            let best = ratio(over(fill, db[i]!, db[i + 1]!, db[i + 2]!), back);
            if (stroke) best = Math.max(best, ratio(over(stroke, db[i]!, db[i + 1]!, db[i + 2]!), back));
            out.push(best);
          } else if (deltas[k]! >= maxDelta * 0.5) {
            out.push(ratio(lum(da[i]!, da[i + 1]!, da[i + 2]!), back));
          }
        }
        out.sort((x, y) => x - y);
        return { pixels: out.length, p10: out[Math.floor(out.length * 0.1)] ?? 1, min: out[0] ?? 1 };
      },
      { a: drawn.toString('base64'), b: behind.toString('base64'), fill: style.fill, stroke: style.stroke, how: mode },
    );
    const reading: InkReading = { probe, text: style.text, need, ratio: round(stats.p10), min: round(stats.min), pixels: stats.pixels };
    if (style.under) reading.under = style.under;
    return reading;
  } finally {
    await el.evaluate((node) => {
      for (const attr of ['data-ink-probe', 'data-ink-clip', 'data-ink-off', 'data-ink-mark-after', 'data-ink-mark']) (node as Element).removeAttribute(attr);
    });
  }
}

/** Measures up to `limit` elements that `locator` finds and that are on show. */
export async function measureAll(page: Page, decoder: Page, locator: Locator, probe: string, kind: InkKind = 'text', limit = 3): Promise<InkReading[]> {
  const out: InkReading[] = [];
  for (const el of await locator.elementHandles()) {
    if (out.length >= limit) break;
    const reading = await measureInk(page, decoder, el, probe, kind);
    if (reading) out.push(reading);
    await el.dispose();
  }
  return out;
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
