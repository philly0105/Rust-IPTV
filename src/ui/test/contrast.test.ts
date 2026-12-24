/**
 * WCAG contrast of what the interface draws, for every room (src/ui/room.ts): the default one, the
 * room of each accent, and pictures of every hue from grey to neon, in the dark, light and OLED
 * themes. Text: 4.5:1 (1.4.3). Control boundaries (--color-border), focus and state indicators: 3:1
 * (1.4.11). Container edges and the divider are decorative and only have to stay quieter than the
 * control border. The room's tokens come from roomColors, the others from src/styles/tokens.css, and
 * the pairs from the classes the components export, so a change to any of them fails here before
 * anyone sees it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { BUTTON_VARIANTS } from '../Button';
import { SWITCH_TONES } from '../Field';
import { GLASS_FOCUS } from '../focus';
import { MENU_BOX, MENU_DANGER, MENU_ITEM_PLAIN } from '../Menu';
import { BADGE_VARIANTS, PROGRESS_FILL, PROGRESS_TRACK } from '../Misc';
import { ACCENT_ROOM_SEEDS, DEFAULT_ROOM_SEED, identTones, roomColors, type RoomSeed, type RoomTheme } from '../room';
import { SEGMENT_TONES, segmentClass } from '../Segmented';
import { oklchHex, tintOf } from '../tint';

const STYLES = join(__dirname, '..', '..', 'styles');
const tokensCss = readFileSync(join(STYLES, 'tokens.css'), 'utf8');
const globalsCss = readFileSync(join(STYLES, 'globals.css'), 'utf8');

type Rgb = readonly [number, number, number];
/** A colour and how opaque it is. */
interface Paint {
  rgb: Rgb;
  alpha: number;
}

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

function hex(h: string): Rgb {
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as unknown as Rgb;
}

/** `#rrggbb`, `#fff` or `rgb(r g b / a)`. Undefined for anything else (a var(), a mix). */
function paint(value: string): Paint | undefined {
  if (/^#[0-9a-f]{6}$/i.test(value)) return { rgb: hex(value), alpha: 1 };
  if (/^#fff$/i.test(value)) return { rgb: WHITE, alpha: 1 };
  const m = /^rgb\((\d+) (\d+) (\d+)(?: \/ ([\d.]+))?\)$/.exec(value);
  return m ? { rgb: [Number(m[1]), Number(m[2]), Number(m[3])], alpha: m[4] ? Number(m[4]) : 1 } : undefined;
}

function luminance([r, g, b]: Rgb): number {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio of two opaque colours. */
function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** `fg` at `alpha` composited over the opaque `bg` (Tailwind's `bg-x/15`). */
function over(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  return [0, 1, 2].map((i) => Math.round(fg[i]! * alpha + bg[i]! * (1 - alpha))) as unknown as Rgb;
}

/** Every `--color-*` a block of CSS sets to a plain colour. */
function colorsIn(css: string): Record<string, Paint> {
  const out: Record<string, Paint> = {};
  for (const m of css.matchAll(/--color-([\w-]+):\s*([^;]+);/g)) {
    const p = paint(m[2]!.trim());
    if (p) out[m[1]!] = p;
  }
  return out;
}

function block(css: string, selector: RegExp): string {
  const body = selector.exec(css)?.[1];
  if (body === undefined) throw new Error(`block ${selector} missing`);
  return body;
}

const BLOCKS: Record<RoomTheme, string> = {
  dark: block(tokensCss, /:root,\s*:root\[data-theme='dark'\]\s*\{([^}]*)\}/),
  light: block(tokensCss, /:root\[data-theme='light'\]\s*\{([^}]*)\}/),
  oled: block(tokensCss, /:root\[data-oled\]:not\(\[data-theme='light'\]\)\s*\{([^}]*)\}/),
};
const DARK = colorsIn(BLOCKS.dark);
const THEMES = Object.keys(BLOCKS) as RoomTheme[];

const SEEDS: [string, RoomSeed][] = [['default', DEFAULT_ROOM_SEED], ...Object.entries(ACCENT_ROOM_SEEDS)];
for (let h = 0; h < 360; h += 6) for (const c of [0, 0.04, 0.08, 0.13, 0.2]) SEEDS.push([`h${h} c${c}`, { c, h }]);

type Tok = (name: string) => Paint;

/** The colours in one room: the room's own over what the theme says over the dark defaults. */
function palette(theme: RoomTheme, seed: RoomSeed): Tok {
  const room = colorsIn(
    Object.entries(roomColors(seed, theme))
      .map(([k, v]) => `--color-${k}: ${v};`)
      .join(''),
  );
  const all = { ...DARK, ...colorsIn(BLOCKS[theme]), ...room };
  return (name) => {
    if (name === 'white') return { rgb: WHITE, alpha: 1 };
    const [, base, part] = /^(.*?)(?:\/(\d+))?$/.exec(name)!;
    const p = base === 'white' ? { rgb: WHITE, alpha: 1 } : all[base!];
    if (!p) throw new Error(`${theme}: --color-${base} missing or not a plain colour`);
    return part ? { rgb: p.rgb, alpha: p.alpha * (Number(part) / 100) } : p;
  };
}

/** Runs `check` in every room of a theme and lists the pairs that fall short, worst first. */
function inEveryRoom(theme: RoomTheme, check: (tok: Tok, needs: (got: number, atLeast: number, what: string) => void) => void): void {
  const short: [number, string][] = [];
  for (const [name, seed] of SEEDS) {
    check(palette(theme, seed), (got, atLeast, what) => {
      if (got < atLeast) short.push([got, `${got.toFixed(2)} < ${atLeast} ${what} in room ${name}`]);
    });
  }
  short.sort((a, b) => a[0] - b[0]);
  expect(short.slice(0, 5).map((s) => s[1])).toEqual([]);
}

/** One paint laid on another; the lower one is opaque. */
const on = (top: Paint, under: Rgb): Rgb => over(top.rgb, top.alpha, under);

/** The page and the sheets on it. */
const SURFACES = ['bg', 'surface', 'surface-2', 'surface-3'] as const;
/** Where text can sit: also in menus and dialogs (deep) and on raised things (lift). */
const GROUNDS = [...SURFACES, 'deep', 'lift'] as const;

/** The resting colour token of a class list (`bg-x`), ignoring variants such as `hover:`. */
function resting(classes: string, prefix = 'bg'): string {
  const hit = classes.split(/\s+/).find((c) => c.startsWith(`${prefix}-`));
  if (!hit) throw new Error(`no resting ${prefix}- class in "${classes}"`);
  return hit.slice(prefix.length + 1);
}

/** A utility's own declarations, without the streaming services' part. */
function utility(name: string): string {
  const at = globalsCss.indexOf(`@utility ${name} {`);
  if (at < 0) throw new Error(`@utility ${name} missing`);
  return globalsCss.slice(at, globalsCss.indexOf('\n}', at)).split(':where(')[0]!;
}

describe('contrast helper', () => {
  it('matches the WCAG reference values', () => {
    expect(contrast(hex('#000000'), hex('#ffffff'))).toBeCloseTo(21, 5);
    expect(contrast(hex('#777777'), hex('#ffffff'))).toBeCloseTo(4.48, 2);
  });
});

for (const theme of THEMES) {
  describe(`${theme} theme, every room`, () => {
    it('every text colour reaches 4.5:1 on the page, its sheets, menus and dialogs', () => {
      inEveryRoom(theme, (tok, needs) => {
        for (const fg of ['fg', 'fg-muted', 'fg-subtle', 'accent', 'danger', 'success', 'warning', 'live']) {
          for (const s of GROUNDS) needs(contrast(tok(fg).rgb, tok(s).rgb), 4.5, `${fg} on ${s}`);
        }
      });
    });

    it('text stays readable on the selected, raised and pressed fills, and on hovered rows', () => {
      inEveryRoom(theme, (tok, needs) => {
        for (const fg of ['fg', 'fg-muted']) for (const s of ['selected', 'raised', 'pressed']) needs(contrast(tok(fg).rgb, tok(s).rgb), 4.5, `${fg} on ${s}`);
        for (const s of ['bg', 'surface', 'surface-2', 'deep'] as const) {
          for (const layer of ['hover', 'active']) {
            const fill = on(tok(layer), tok(s).rgb);
            for (const fg of ['fg', 'fg-muted']) needs(contrast(tok(fg).rgb, fill), 4.5, `${fg} on ${s} + ${layer}`);
          }
          needs(contrast(tok('fg-subtle').rgb, on(tok('hover'), tok(s).rgb)), 4.5, `fg-subtle on hovered ${s}`);
        }
      });
    });

    it('a hovered row stands off its ground, and a pressed one more', () => {
      inEveryRoom(theme, (tok, needs) => {
        for (const s of ['bg', 'surface', 'deep'] as const) needs(contrast(on(tok('hover'), tok(s).rgb), tok(s).rgb), 1.1, `hover on ${s}`);
        needs(tok('active').alpha / tok('hover').alpha, 1.3, 'active over hover');
        for (const s of ['bg', 'surface'] as const) needs(contrast(tok('selected').rgb, tok(s).rgb), 1.08, `selected on ${s}`);
      });
    });

    it('control borders, focus rings and marks reach 3:1 on the page, its sheets, menus and dialogs (WCAG 1.4.11)', () => {
      inEveryRoom(theme, (tok, needs) => {
        for (const mark of ['border', 'focus', 'accent', 'accent-mark']) {
          for (const s of GROUNDS) needs(contrast(tok(mark).rgb, tok(s).rgb), 3, `${mark} on ${s}`);
        }
        // The word "Live" always stands beside its dot, so the dot is never the only sign; on the page and the sheets it carries itself.
        for (const s of ['bg', 'surface', 'deep'] as const) needs(contrast(tok('live-dot').rgb, tok(s).rgb), 3, `live-dot on ${s}`);
        needs(contrast(tok('accent-mark').rgb, tok('selected').rgb), 3, 'mark on selected');
      });
    });

    it('the two parts of a chart’s bars stand off the page, its cards and each other', () => {
      inEveryRoom(theme, (tok, needs) => {
        for (const s of ['bg', 'surface', 'deep'] as const) needs(contrast(tok('light').rgb, tok(s).rgb), 3, `light on ${s}`);
        needs(contrast(tok('accent-mark').rgb, tok('light').rgb), 2, 'accent-mark beside light');
      });
    });

    it('hairlines stay quieter than a control’s border, and still show', () => {
      inEveryRoom(theme, (tok, needs) => {
        for (const s of ['bg', 'surface', 'deep'] as const) {
          const [divider, edge, border] = ['divider', 'edge', 'border'].map((k) => contrast(on(tok(k), tok(s).rgb), tok(s).rgb)) as [number, number, number];
          needs(edge / divider, 1, `edge against divider on ${s}`);
          needs(border / edge, 1.5, `border against edge on ${s}`);
          needs(divider, 1.1, `divider on ${s}`);
        }
      });
    });

    it('what is on: dark ink reads on the pale fill, whatever tone it asks for, and the fill stands off everything', () => {
      const pale = colorsIn(utility('on-pale'));
      const shares = [...utility('on-pale').matchAll(/--color-(fg-\w+): color-mix\(in srgb, var\(--color-ink\) (\d+)%, var\(--color-pale\)\)/g)];
      expect(shares.map((m) => m[1])).toEqual(['fg-muted', 'fg-subtle']);
      inEveryRoom(theme, (tok, needs) => {
        const [fill, ink] = [tok('pale').rgb, tok('ink').rgb];
        needs(contrast(ink, fill), 7, 'ink on pale');
        for (const [, name, share] of shares) needs(contrast(over(ink, Number(share) / 100, fill), fill), 4.5, `${name} on pale`);
        for (const tone of ['danger', 'live', 'success', 'warning']) needs(contrast(pale[tone]!.rgb, fill), 4.5, `${tone} on pale`);
        needs(contrast(pale['live-dot']!.rgb, fill), 3, 'the live dot on pale');
        for (const s of [...GROUNDS, 'selected']) needs(contrast(fill, tok(s).rgb), 3, `pale on ${s}`);
      });
    });

    it('buttons: each one’s words reach 4.5:1 at rest, hovered and pressed, on the page and on any picture', () => {
      expect(BUTTON_VARIANTS.primary).toMatch(/^bg-accent-solid text-accent-solid-fg /);
      expect(BUTTON_VARIANTS.secondary).toMatch(/^pill-dark text-fg /);
      expect(BUTTON_VARIANTS.danger).toMatch(/^pill-danger hover:bg-danger-solid hover:text-white /);
      const dark = Number(/background-color: color-mix\(in srgb, var\(--color-deep\) (\d+)%, transparent\)/.exec(utility('pill-dark'))![1]) / 100;
      expect(utility('pill-dark-hover')).toContain('background-color: var(--color-lift)');
      const shadow = paint(/background-color: (rgb\([^)]*\))/.exec(utility('pill-danger'))![1]!)!;
      inEveryRoom(theme, (tok, needs) => {
        for (const k of ['accent-solid', 'accent-solid-hover', 'accent-solid-pressed']) needs(contrast(tok('accent-solid-fg').rgb, tok(k).rgb), 7, `primary text on ${k}`);
        for (const [under, what] of [...GROUNDS.map((s) => [tok(s).rgb, s] as const), [BLACK, 'a black picture'] as const, [WHITE, 'a white picture'] as const]) {
          needs(contrast(tok('fg').rgb, over(tok('deep').rgb, dark, under)), 4.5, `a dark button’s text over ${what}`);
        }
        needs(contrast(tok('fg').rgb, tok('lift').rgb), 4.5, 'a hovered dark button’s text');
        for (const s of ['bg', 'surface', 'surface-2', 'deep'] as const) needs(contrast(tok('danger').rgb, on(shadow, tok(s).rgb)), 4.5, `a delete button’s text on ${s}`);
        for (const k of ['danger-solid', 'danger-solid-hover', 'danger-solid-pressed', 'live-solid']) needs(contrast(WHITE, tok(k).rgb), 4.5, `white on ${k}`);
        needs(contrast(tok('accent-fg').rgb, tok('accent').rgb), 4.5, 'accent-fg on accent');
        needs(contrast(tok('accent-fg').rgb, tok('accent-pressed').rgb), 4.5, 'accent-fg on accent-pressed');
      });
    });

    // Read from the classes Switch renders (SWITCH_TONES), so the guard cannot drift from the component.
    it('the switch: its knob reaches 3:1 on its track, and on is a pale track that reaches 3:1 on every surface', () => {
      inEveryRoom(theme, (tok, needs) => {
        for (const s of GROUNDS) {
          const ground = tok(s).rgb;
          for (const state of ['off', 'on'] as const) {
            const { track, knob } = SWITCH_TONES[state];
            needs(contrast(tok(resting(knob)).rgb, on(tok(resting(track)), ground)), 3, `${state} knob on its track on ${s}`);
          }
          needs(contrast(tok(resting(SWITCH_TONES.off.knob)).rgb, ground), 3, `off knob against ${s}`);
          needs(contrast(tok(resting(SWITCH_TONES.on.track)).rgb, ground), 3, `on track against ${s}`);
        }
      });
    });

    // The chosen segment (Segmented, pill Tabs) has no ring: the pale thumb itself is the state.
    it('the chosen segment reaches 3:1 on its dark track, and the others’ words 4.5:1', () => {
      expect(SEGMENT_TONES.default.track).toBe('pill-dark');
      expect(SEGMENT_TONES.default.thumb).toMatch(/^on-pale\b/);
      expect(segmentClass(true)).toContain('on-pale');
      expect(resting(SEGMENT_TONES.default.rest, 'text')).toBe('fg-muted');
      inEveryRoom(theme, (tok, needs) => {
        for (const s of GROUNDS) {
          const track = over(tok('deep').rgb, 0.78, tok(s).rgb);
          needs(contrast(tok('pale').rgb, track), 3, `thumb on the track on ${s}`);
          needs(contrast(tok('fg-muted').rgb, track), 4.5, `an unchosen segment on ${s}`);
        }
      });
    });

    it('a progress fill reaches 3:1 on the track it is drawn on: white by default, the quiet one 2.5:1 beside its words', () => {
      const track = resting(PROGRESS_TRACK.theme);
      expect(resting(PROGRESS_FILL.quiet)).not.toMatch(/accent/);
      inEveryRoom(theme, (tok, needs) => {
        for (const s of GROUNDS) {
          const rest = on(tok(track), tok(s).rgb);
          for (const tone of ['accent', 'success', 'danger', 'fg'] as const) needs(contrast(tok(resting(PROGRESS_FILL[tone])).rgb, rest), 3, `${tone} fill on ${s}`);
          needs(contrast(tok(resting(PROGRESS_FILL.quiet)).rgb, rest), 2.5, `quiet fill on ${s}`);
        }
      });
    });

    // The thumb says the value (the mark tone, 3:1 above); the filled part repeats it.
    it('a slider: the rest of its track reaches 3:1 on the page, a sheet and a dialog, and its white part 2.5:1 on the rest', () => {
      const rest = paint(/--slider-rest:\s*([^;]+);/.exec(utility('slider'))![1]!)!;
      inEveryRoom(theme, (tok, needs) => {
        for (const s of ['bg', 'surface', 'deep'] as const) {
          const track = on(rest, tok(s).rgb);
          needs(contrast(track, tok(s).rgb), 3, `the rest of the track on ${s}`);
          needs(contrast(tok('accent-mark').rgb, track), 2.5, `the fill on the track on ${s}`);
        }
      });
    });

    it('badges keep 4.5:1 text on their fill over each surface', () => {
      inEveryRoom(theme, (tok, needs) => {
        for (const tone of ['neutral', 'success', 'warning', 'danger'] as const) {
          const [fill, text] = [resting(BADGE_VARIANTS[tone]), resting(BADGE_VARIANTS[tone], 'text')];
          for (const s of ['bg', 'surface', 'surface-2', 'deep'] as const) needs(contrast(tok(text).rgb, on(tok(fill), tok(s).rgb)), 4.5, `${tone} badge on ${s}`);
        }
      });
    });

    it('menus: a destructive item reads at rest and turns solid red with white text under the pointer and focus', () => {
      expect(MENU_BOX.split(' ')).toContain('bg-deep');
      expect(MENU_ITEM_PLAIN).toMatch(/^text-fg not-aria-disabled:hover:on-white focus-visible:on-white/);
      const classes = MENU_DANGER.split(' ');
      expect(classes).toContain('text-danger');
      for (const state of ['not-aria-disabled:hover', 'focus-visible']) expect(classes).toEqual(expect.arrayContaining([`${state}:bg-danger-solid`, `${state}:text-white`]));
      inEveryRoom(theme, (tok, needs) => {
        needs(contrast(tok('danger').rgb, tok('deep').rgb), 4.5, 'Delete at rest');
        needs(contrast(WHITE, tok('danger-solid').rgb), 4.5, 'Delete under the pointer');
      });
    });

    it('a loading placeholder stands off the page and the sheets', () => {
      expect(tokensCss).toMatch(/--color-skeleton:\s*var\(--color-surface-2\)/);
      inEveryRoom(theme, (tok, needs) => {
        for (const s of ['bg', 'surface'] as const) needs(contrast(tok('surface-2').rgb, tok(s).rgb), 1.07, `skeleton on ${s}`);
      });
    });

    it('text on glass reaches 4.5:1 over black and over white, and marks and focus 3:1', () => {
      expect(GLASS_FOCUS).toContain('[--color-focus:var(--color-glass-accent)]');
      for (const selected of [true, false]) expect(segmentClass(selected, 'glass')).toContain('[--color-focus:var(--color-glass-accent)]');
      expect(segmentClass(true, 'default')).not.toContain('--color-glass-accent');
      const segments = Number(/^white\/(\d+)$/.exec(resting(SEGMENT_TONES.glass.track))![1]) / 100;
      inEveryRoom(theme, (tok, needs) => {
        for (const surface of ['glass', 'glass-strong']) {
          for (const [under, what] of [[BLACK, 'black'], [WHITE, 'white']] as const) {
            const fill = on(tok(surface), under);
            for (const fg of ['on-glass', 'on-glass-muted']) needs(contrast(tok(fg).rgb, fill), 4.5, `${fg} on ${surface} over ${what}`);
            needs(contrast(tok('glass-accent').rgb, fill), 3, `the mark on ${surface} over ${what}`);
            // Segments sit in strong glass: the player's menus and the wall's toolbar.
            if (surface === 'glass-strong') needs(contrast(tok('pale').rgb, over(WHITE, segments, fill)), 3, `a chosen segment on ${surface} over ${what}`);
          }
        }
        needs(contrast(tok('glass-accent-fg').rgb, tok('glass-accent').rgb), 4.5, 'text on the glass accent');
        needs(tok('glass-strong').alpha, tok('glass').alpha, 'strong glass against plain');
        for (const tone of ['glass', 'glass-quiet'] as const) {
          const track = tok(resting(PROGRESS_TRACK.glass));
          needs(track.alpha, 0.85, 'the glass track’s opacity');
          for (const under of [BLACK, WHITE]) needs(contrast(tok(resting(PROGRESS_FILL[tone])).rgb, on(track, under)), 3, `${tone} fill`);
        }
      });
    });

    it('guide: every genre mark reaches 3:1 on the grid’s fills', () => {
      const section = /==== Guide genre colours \(CB-GUIDE-GENRE\) ==== begin([\s\S]*?)==== Guide genre colours ==== end/.exec(tokensCss)![1]!;
      const genres = colorsIn(section);
      expect(Object.keys(genres).sort()).toEqual(['genre-kids', 'genre-movie', 'genre-news', 'genre-series', 'genre-sports']);
      inEveryRoom(theme, (tok, needs) => {
        const fills: [string, Rgb][] = [...GROUNDS.map((s) => [s, tok(s).rgb] as [string, Rgb]), ['selected', tok('selected').rgb], ['the airing cell', on(tok('active'), tok('deep').rgb)]];
        for (const [name, mark] of Object.entries(genres)) for (const [what, fill] of fills) needs(contrast(mark.rgb, fill), 3, `${name} on ${what}`);
      });
    });
  });
}

describe('white paper: menus under the pointer, toasts, tooltips', () => {
  it('every tone reaches 4.5:1 on it, and on its own fills', () => {
    const own = colorsIn(utility('on-white'));
    expect(utility('on-white')).toContain('background-color: #fff');
    for (const tone of ['fg', 'fg-muted', 'fg-subtle', 'accent', 'danger', 'live', 'success', 'warning']) {
      for (const s of ['surface-2', 'surface-3']) expect(contrast(own[tone]!.rgb, own[s]!.rgb), `${tone} on ${s}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(own[tone]!.rgb, WHITE), tone).toBeGreaterThanOrEqual(4.5);
    }
    expect(utility('paper')).toContain('@apply on-white');
  });
});

describe('OLED black', () => {
  it('puts the page and its sheets on true black in every room, and keeps the colour in what is raised', () => {
    for (const [name, seed] of SEEDS) {
      const c = roomColors(seed, 'oled');
      expect([c.bg, c.surface], name).toEqual(['#000000', '#000000']);
      expect(contrast(hex(c.lift), BLACK), name).toBeGreaterThan(1.2);
    }
  });
});

describe('Tailwind theme mapping', () => {
  const theme = globalsCss.split('@layer base')[0]!;

  it('exposes the tokens as utility colours, with the dark block’s values, so a utility never shows a stale colour', () => {
    const mapped = colorsIn(theme);
    for (const [k, p] of Object.entries(DARK)) {
      // The rest is read as bg-(--color-x) or through another token.
      if (/^(logo-plate|skeleton|glass-accent)/.test(k)) continue;
      expect(mapped[k], `--color-${k}`).toEqual(p);
    }
  });

  // DS-ELEVATION-THEMES: Tailwind 4 inlines a literal @theme shadow into the utility, so the light
  // and OLED values in tokens.css never applied. The utilities must point at the theme variables.
  it('maps shadow-1 to shadow-3 onto the per-theme --elevation-N variables', () => {
    for (const n of [1, 2, 3]) expect(theme).toMatch(new RegExp(String.raw`--shadow-${n}:\s*var\(--elevation-${n}\)\s*;`));
    expect(theme).not.toMatch(/--shadow-\d+:(?!\s*var\(--elevation-)/);
    // Light keeps the dark theme's: it is the same room with the lamps up.
    for (const body of [BLOCKS.dark, BLOCKS.oled]) {
      for (const n of [1, 2, 3]) expect(body, `--elevation-${n}`).toMatch(new RegExp(String.raw`--elevation-${n}:\s*[^;]+;`));
    }
    // The old per-theme --shadow-N values were dead (nothing read them); none may come back.
    expect(tokensCss).not.toMatch(/--shadow-\d+\s*:/);
  });

  it('sets a blur length for glass', () => {
    expect(tokensCss).toMatch(/--blur-glass:\s*\d+px/);
    expect(theme).toMatch(/--blur-glass:/);
  });
});

describe('artwork fallbacks (src/ui/tint.ts, identTones)', () => {
  // One name per hue: nameHue spreads names over twelve hues, and each has its own stops.
  const names: string[] = [];
  for (let i = 0; names.length < 12 && i < 500; i++) {
    const name = `Channel ${i}`;
    if (!names.some((n) => tintOf(n).hue === tintOf(name).hue)) names.push(name);
  }

  it('covers all twelve hues', () => expect(names).toHaveLength(12));

  it('white initials at 80% reach 4.5:1 on both stops of every hue', () => {
    for (const name of names) {
      for (const stop of tintOf(name).dark) expect(contrast(over(WHITE, 0.8, hex(stop)), hex(stop)), `${tintOf(name).hue}: ${stop}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps every hue at one brightness, so no tile glows or sinks beside the others', () => {
    const spread = (lums: number[]) => Math.max(...lums) / Math.min(...lums);
    // Under HSL at one lightness the brightest hue was about three times the darkest.
    expect(spread(names.map((n) => luminance(hex(tintOf(n).dark[0]))))).toBeLessThan(1.35);
    expect(spread(SEEDS.map(([, seed]) => luminance(hex(identTones(seed)[0]))))).toBeLessThan(1.35);
  });

  it('white words reach 4.5:1 on a channel’s own card', () => {
    for (const [name, seed] of SEEDS) for (const tone of identTones(seed)) expect(contrast(WHITE, hex(tone)), name).toBeGreaterThanOrEqual(4.5);
  });

  it('converts OKLCH to sRGB', () => {
    expect(oklchHex(1, 0, 0)).toBe('#ffffff');
    expect(oklchHex(0, 0, 0)).toBe('#000000');
    // OKLCH's reference red, green and blue.
    expect(oklchHex(0.627955, 0.257683, 29.234)).toBe('#ff0000');
    expect(oklchHex(0.86644, 0.294827, 142.495)).toBe('#00ff00');
    expect(oklchHex(0.452014, 0.313214, 264.052)).toBe('#0000ff');
  });
});
