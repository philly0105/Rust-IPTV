/**
 * Every service look under src/features/streaming/services: the token block's selector and
 * format, the full token list, every contrast pair the theme contract names, and the scoping,
 * blur, import and URL rules for the rest of its CSS. Each failure names the look, the rule or
 * pair, and the measured value, and all of a look's failures are listed together.
 *
 * The colour arithmetic is the app's own (src/ui/test/contrast.test.ts).
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { SERVICE_IDS, isServiceId, type ServiceId } from '@/api/types';
import type { ServiceBrand } from '../kit/theme';
import { referenceBrand } from '../services/_default/brand';

const SERVICES_DIR = resolve(__dirname, '../services');
const REFERENCE = '_default';

type Rgb = readonly [number, number, number];

function hex(h: string): Rgb {
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as unknown as Rgb;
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

/** `fg` at `alpha` composited over the opaque `bg`. */
function over(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  return [0, 1, 2].map((i) => Math.round(fg[i]! * alpha + bg[i]! * (1 - alpha))) as unknown as Rgb;
}

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];

export const HEX_TOKENS = [
  'bg',
  'surface',
  'surface-2',
  'surface-3',
  'pressed',
  'raised',
  'selected',
  'border',
  'edge',
  'divider',
  'fg',
  'fg-muted',
  'fg-subtle',
  'accent',
  'accent-hover',
  'accent-pressed',
  'accent-fg',
  'accent-mark',
  'accent-solid',
  'accent-solid-hover',
  'accent-solid-pressed',
  'accent-solid-fg',
  'danger',
  'danger-solid',
  'danger-solid-hover',
  'danger-solid-pressed',
  'success',
  'warning',
  'live',
  'live-solid',
  'focus',
  'skeleton',
  'skeleton-shine',
  'logo-plate',
  'logo-plate-dark',
  'on-glass',
  'on-glass-muted',
  'glass-accent',
  'glass-accent-fg',
] as const;
export const LAYER_TOKENS = ['hover', 'active', 'scrim', 'glow', 'glass', 'glass-strong', 'glass-border'] as const;
const OTHER_TOKENS = ['--elevation-1', '--elevation-2', '--elevation-3', '--font-sans', '--font-display'] as const;

const SURFACES = ['bg', 'surface', 'surface-2', 'surface-3'] as const;
const TEXT_ON_SURFACES = ['fg', 'fg-muted', 'fg-subtle', 'accent', 'danger', 'success', 'warning', 'live'] as const;
const MARKS_ON_SURFACES = ['border', 'focus', 'accent-mark'] as const;

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The selector a look's token block must use. */
export function tokenSelector(id: string): string {
  return id === REFERENCE ? "html[data-service][data-theme='dark']" : `:root[data-service='${id}'][data-theme='dark']`;
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

interface CssNode {
  prelude: string;
  body: string;
  children: CssNode[] | null;
}

/** A small brace-matching parser: enough to walk rules and the at-rules that nest them. */
export function parseCss(css: string): CssNode[] {
  const out: CssNode[] = [];
  let i = 0;
  let start = 0;
  while (i < css.length) {
    const ch = css[i];
    if (ch === ';' && css.slice(start, i).trim().startsWith('@')) {
      out.push({ prelude: css.slice(start, i).trim(), body: '', children: null });
      start = i + 1;
    } else if (ch === '{') {
      let depth = 1;
      let j = i + 1;
      while (j < css.length && depth > 0) {
        if (css[j] === '{') depth++;
        else if (css[j] === '}') depth--;
        j++;
      }
      const prelude = css.slice(start, i).trim();
      const body = css.slice(i + 1, j - 1);
      const nests = /^@(media|supports|container|layer)\b/i.test(prelude);
      out.push({ prelude, body, children: nests ? parseCss(body) : null });
      i = j;
      start = j;
      continue;
    }
    i++;
  }
  return out;
}

/** Splits a selector list on its top-level commas. */
function selectorsOf(prelude: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of prelude) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

/** The first compound selector: everything before the first descendant or other combinator. */
function firstCompound(selector: string): string {
  let depth = 0;
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i]!;
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (depth === 0 && /[\s>+~]/.test(ch)) return selector.slice(0, i);
  }
  return selector;
}

/** True when the selector can match only while this look's service is on <html>. */
function scopedTo(selector: string, id: string): boolean {
  const head = firstCompound(selector);
  return /^(:root|html)/.test(head) && head.includes(`[data-service='${id}']`);
}

const MOTION_GUARD = "html:not([data-reduced-motion='true'])";

interface Look {
  id: string;
  css: string;
  brands: ServiceBrand[];
}

const BRAND_MODULES = import.meta.glob<{ brand?: ServiceBrand }>('../services/*/brand.tsx', { eager: true });

function looks(): Look[] {
  const dirs = readdirSync(SERVICES_DIR).filter((d) => statSync(join(SERVICES_DIR, d)).isDirectory());
  return dirs.map((id) => {
    let css = '';
    try {
      css = readFileSync(join(SERVICES_DIR, id, 'theme.css'), 'utf8');
    } catch {
      // Reported below as a missing file.
    }
    const brands: ServiceBrand[] = [];
    if (id === REFERENCE) brands.push(...SERVICE_IDS.map((s: ServiceId) => referenceBrand(s)));
    else {
      const mod = BRAND_MODULES[`../services/${id}/brand.tsx`];
      if (mod?.brand) brands.push(mod.brand);
    }
    return { id, css, brands };
  });
}

interface Parsed {
  hex: Record<string, Rgb>;
  layers: Record<string, { rgb: Rgb; alpha: number }>;
  problems: string[];
}

function parseTokens(look: Look): Parsed {
  const problems: string[] = [];
  const out: Parsed = { hex: {}, layers: {}, problems };
  const css = stripComments(look.css);
  const sel = tokenSelector(look.id);
  const m = new RegExp(`${escapeRe(sel)}\\s*\\{([^}]*)\\}`).exec(css);
  if (!m) {
    problems.push(`token block missing: the file needs exactly \`${sel} { ... }\` with no nested braces`);
    return out;
  }
  const body = m[1]!;
  if (!/color-scheme:\s*dark\s*;/.test(body)) problems.push('token block: `color-scheme: dark;` missing');
  for (const name of HEX_TOKENS) {
    const decl = new RegExp(`--color-${escapeRe(name)}:\\s*([^;]+);`).exec(body);
    if (!decl) problems.push(`--color-${name} missing`);
    else if (!/^#[0-9a-f]{6}$/i.test(decl[1]!.trim())) problems.push(`--color-${name} is "${decl[1]!.trim()}", needs six-digit hex`);
    else out.hex[name] = hex(decl[1]!.trim());
  }
  for (const name of LAYER_TOKENS) {
    const decl = new RegExp(`--color-${escapeRe(name)}:\\s*([^;]+);`).exec(body);
    const v = decl?.[1]?.trim();
    const rgba = v ? /^rgb\((\d{1,3}) (\d{1,3}) (\d{1,3}) \/ (0|1|0?\.\d+|1\.0+)\)$/.exec(v) : null;
    if (!decl) problems.push(`--color-${name} missing`);
    else if (!rgba) problems.push(`--color-${name} is "${v}", needs rgb(r g b / a) with single spaces`);
    else out.layers[name] = { rgb: [Number(rgba[1]), Number(rgba[2]), Number(rgba[3])], alpha: Number(rgba[4]) };
  }
  for (const name of OTHER_TOKENS) {
    const decl = new RegExp(`${escapeRe(name)}:\\s*([^;]+);`).exec(body);
    if (!decl) problems.push(`${name} missing`);
    else if (name.startsWith('--font') && !/(sans-serif|serif|system-ui|monospace|cursive)\s*$/.test(decl[1]!.trim()))
      problems.push(`${name} must end in a generic family (system fallbacks), is "${decl[1]!.trim()}"`);
  }
  return out;
}

function contrastProblems(look: Look, t: Parsed): string[] {
  const problems: string[] = [];
  const pair = (fgName: string, fg: Rgb | undefined, bgName: string, bg: Rgb | undefined, min: number) => {
    if (!fg || !bg) return;
    const r = contrast(fg, bg);
    if (r < min) problems.push(`${fgName} on ${bgName} is ${r.toFixed(2)}:1, needs ${min}`);
  };
  const c = t.hex;
  for (const s of SURFACES) for (const f of TEXT_ON_SURFACES) pair(f, c[f], s, c[s], 4.5);
  for (const s of ['selected', 'raised']) for (const f of ['fg', 'fg-muted']) pair(f, c[f], s, c[s], 4.5);
  pair('accent-fg', c['accent-fg'], 'accent', c['accent'], 4.5);
  for (const s of ['accent-solid', 'accent-solid-hover', 'accent-solid-pressed']) pair('accent-solid-fg', c['accent-solid-fg'], s, c[s], 4.5);
  pair('white', WHITE, 'danger-solid', c['danger-solid'], 4.5);
  pair('white', WHITE, 'live-solid', c['live-solid'], 4.5);
  for (const s of SURFACES) for (const f of MARKS_ON_SURFACES) pair(f, c[f], s, c[s], 3);
  for (const glassName of ['glass', 'glass-strong']) {
    const glass = t.layers[glassName];
    if (!glass) continue;
    for (const [under, base] of [
      ['black', BLACK],
      ['white', WHITE],
    ] as const) {
      const panel = over(glass.rgb, glass.alpha, base);
      for (const f of ['on-glass', 'on-glass-muted']) pair(f, c[f], `${glassName} over ${under}`, panel, 4.5);
    }
  }
  pair('glass-accent-fg', c['glass-accent-fg'], 'glass-accent', c['glass-accent'], 4.5);
  if (look.id !== REFERENCE && look.brands.length === 0) problems.push('brand.tsx missing or exports no `brand`');
  for (const brand of look.brands.slice(0, 1)) {
    if (look.id !== REFERENCE && brand.id !== look.id) problems.push(`brand.id is "${brand.id}", the folder is "${look.id}"`);
    if (!/^#[0-9a-f]{6}$/i.test(brand.color) || !/^#[0-9a-f]{6}$/i.test(brand.ink)) {
      problems.push(`brand.color and brand.ink must be six-digit hex, are "${brand.color}" and "${brand.ink}"`);
    } else pair('brand.ink', hex(brand.ink), 'brand.color', hex(brand.color), 4.5);
  }
  return problems;
}

const LENGTH_PX: Record<string, number> = { px: 1, rem: 16, em: 16 };

function ruleProblems(look: Look): string[] {
  const problems: string[] = [];
  const raw = stripComments(look.css);
  if (/backdrop-filter\s*:/i.test(raw)) problems.push('declares backdrop-filter (frosted glass is the glass-blur class in markup)');
  if (/@import\b/i.test(raw)) problems.push('uses @import');
  for (const m of raw.matchAll(/url\(\s*(['"]?)([^'")]*)\1\s*\)/g)) {
    const target = m[2]!.trim();
    const packaged = /^@fontsource(-variable)?\//.test(target) || target.startsWith('./') || target.startsWith('data:');
    if (!packaged) problems.push(`url(${target}) points outside the package files (use @fontsource/... or a file in the look's folder)`);
  }
  for (const m of raw.matchAll(/blur\(\s*([\d.]+)(px|rem|em)?\s*\)/g)) {
    const px = Number(m[1]) * (LENGTH_PX[m[2] ?? 'px'] ?? 1);
    if (px > 12) problems.push(`blur(${m[1]}${m[2] ?? ''}) is over 12px`);
  }

  const tokenSel = tokenSelector(look.id);
  const walk = (nodes: CssNode[], motionMedia: boolean) => {
    for (const node of nodes) {
      const p = node.prelude;
      if (p.startsWith('@')) {
        if (/^@font-face/i.test(p)) {
          if (!/font-display:\s*swap\s*;/.test(node.body)) problems.push('@font-face without font-display: swap');
          if (!/unicode-range\s*:/.test(node.body)) problems.push('@font-face without unicode-range');
          continue;
        }
        if (/^@(-webkit-)?keyframes/i.test(p)) continue;
        if (node.children) {
          const isMotion = /prefers-reduced-motion:\s*no-preference/.test(p);
          walk(node.children, motionMedia || isMotion);
          continue;
        }
        if (!/^@charset/i.test(p)) problems.push(`unexpected at-rule "${p}"`);
        continue;
      }
      if (p === tokenSel) {
        if (motionMedia) problems.push('token block sits inside a media query');
        continue;
      }
      for (const sel of selectorsOf(p)) {
        if (!scopedTo(sel, look.id)) problems.push(`rule "${sel}" is not scoped to :root[data-service='${look.id}']`);
      }
      const moves = /(^|;|\s)(animation(-name)?|transition(-property)?)\s*:\s*(?!none\s*(;|$))/.test(node.body);
      if (moves) {
        const guarded = selectorsOf(p).every((s) => s.includes(MOTION_GUARD));
        if (!motionMedia || !guarded)
          problems.push(`rule "${p}" animates outside @media (prefers-reduced-motion: no-preference) and ${MOTION_GUARD}`);
      }
    }
  };
  walk(parseCss(raw), false);
  return problems;
}

const ALL = looks();

describe('service looks', () => {
  it('finds the reference look and only service folders', () => {
    expect(ALL.map((l) => l.id)).toContain(REFERENCE);
    for (const l of ALL) expect(l.id === REFERENCE || isServiceId(l.id), `folder services/${l.id} is not a service id`).toBe(true);
  });

  it.each(ALL.map((l) => [l.id, l] as const))('%s: tokens, contrast and scoping', (_id, look) => {
    const problems: string[] = [];
    if (!look.css) problems.push('theme.css missing or empty');
    else {
      const tokens = parseTokens(look);
      problems.push(...tokens.problems, ...contrastProblems(look, tokens), ...ruleProblems(look));
    }
    expect(problems, `look "${look.id}":\n  ${problems.join('\n  ')}`).toEqual([]);
  });
});

describe('the checks themselves', () => {
  const sample = (css: string, id = 'netflix'): string[] => ruleProblems({ id, css, brands: [] });

  it('accepts scoped rules, guarded motion, keyframes and packaged fonts', () => {
    expect(
      sample(`
        :root[data-service='netflix'] [data-svc='nav-link'] { color: red; }
        html:not([data-reduced-motion='true'])[data-service='netflix'] .x { color: red; }
        @font-face { font-family: 'X'; font-display: swap; src: url('@fontsource/x/files/x.woff2'); unicode-range: U+0000-00FF; }
        @keyframes nf-in { to { opacity: 1; } }
        @media (prefers-reduced-motion: no-preference) {
          html:not([data-reduced-motion='true']):root[data-service='netflix'] [data-svc='card'] { transition: scale 200ms; }
        }
      `),
    ).toEqual([]);
  });

  it('rejects an unscoped rule, a rule for another service, outside hosts, backdrop-filter and unguarded motion', () => {
    const found = sample(`
      [data-svc='top-bar'] { color: red; }
      :root[data-service='hulu'] .x { color: red; }
      :root[data-service='netflix'] .y { background: url('https://cdn.invalid/a.png'); backdrop-filter: blur(4px); }
      :root[data-service='netflix'] .z { transition: opacity 1s; }
    `);
    expect(found.some((p) => p.includes(`rule "[data-svc='top-bar']"`))).toBe(true);
    expect(found.some((p) => p.includes(`:root[data-service='hulu'] .x`))).toBe(true);
    expect(found.some((p) => p.startsWith('url(https'))).toBe(true);
    expect(found.some((p) => p.includes('backdrop-filter'))).toBe(true);
    expect(found.some((p) => p.includes('animates outside'))).toBe(true);
  });

  it('names the pair and the measured ratio', () => {
    const css = `:root[data-service='netflix'][data-theme='dark'] { --color-bg: #000000; --color-fg: #111111; }`;
    const look: Look = { id: 'netflix', css, brands: [] };
    const found = contrastProblems(look, parseTokens(look));
    expect(found).toContain('fg on bg is 1.11:1, needs 4.5');
  });
});
