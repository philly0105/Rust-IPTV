/**
 * The two colours a match-up is drawn in, one per team. The feed may name any colour at all, near white,
 * lemon, black, the same navy for both sides, or none, and white numbers stand on it. So a team's colour lends
 * its hue and its strength, its lightness is held where white reads, and the result is measured, not trusted.
 * Two halves that would look alike are told apart by the visitors' second colour, as their shirts are.
 */

import { flatterSeed, rgbToOklch, type RoomSeed } from '@/ui/room';
import { nameHue, oklchFit } from '@/ui/tint';

import type { GameTeam } from './types';

type TeamColors = Pick<GameTeam, 'color' | 'alternateColor' | 'displayName'>;
/** OKLCH: lightness 0..1, chroma, hue in degrees. */
type Lch = readonly [l: number, c: number, h: number];

export interface MatchTones {
  /** `#rrggbb`, white text reads on it. */
  away: string;
  home: string;
  /** What the pair lends the room (src/shell/ambient.ts). */
  seed: RoomSeed;
}

/** The least contrast of white text on a half (WCAG AA for text of any size). */
export const MIN_CONTRAST = 4.5;
const DARKEST = 0.29;
const LIGHTEST = 0.46;
const STRONGEST = 0.17;
/** Two halves nearer to each other than this (in OKLab) look like one. */
const APART = 0.1;
/** Under this chroma a colour is a grey. */
const GREY = 0.035;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function parse(hex: string | null): Lch | null {
  if (!hex) return null;
  const full = hex.length === 3 ? [...hex].map((d) => d + d).join('') : hex;
  const n = /^[0-9a-f]{6}$/i.test(full) ? parseInt(full, 16) : NaN;
  return Number.isNaN(n) ? null : rgbToOklch(n >> 16, (n >> 8) & 255, n & 255);
}

/** The contrast of white text on `#rrggbb`, as WCAG measures it. */
export function whiteContrast(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

/** Darkened, gold turns to mud and lime to olive: gold goes to bronze, lime to grass. */
function hold([l, c, h]: Lch): Lch {
  const light = clamp(l, DARKEST, LIGHTEST);
  if (h >= 62 && h < 104 && c > GREY) return [light, Math.min(c, 0.11), 54 + (h - 62) * 0.28];
  if (h >= 104 && h < 138 && c > GREY) return [light, Math.min(c, 0.13), 138 + (h - 104) * 0.2];
  return [light, Math.min(c, STRONGEST), h];
}

/** The colour on screen: darker until white reads on it. */
function paint([l, c, h]: Lch): string {
  let light = l;
  let hex = oklchFit(light, c, h);
  while (whiteContrast(hex) < MIN_CONTRAST && light > 0) {
    light -= 0.01;
    hex = oklchFit(light, c, h);
  }
  return hex;
}

function distance([l1, c1, h1]: Lch, [l2, c2, h2]: Lch): number {
  const rad = Math.PI / 180;
  return Math.hypot(l1 - l2, c1 * Math.cos(h1 * rad) - c2 * Math.cos(h2 * rad), c1 * Math.sin(h1 * rad) - c2 * Math.sin(h2 * rad));
}

/** A team's colours to draw it in, the first one first: its own, then its second, white last. */
function choices(team: TeamColors): Lch[] {
  const own = [parse(team.color), parse(team.alternateColor)].filter((c): c is Lch => c !== null);
  // Darkened, white is a grey that says nothing about the team.
  const says = own.filter(([l, c]) => l < 0.75 || c >= GREY);
  const list = (says.length > 0 ? says : own).map(hold);
  return list.length > 0 ? list : [[0.4, 0.08, nameHue(team.displayName)]];
}

function pair(away: readonly Lch[], home: readonly Lch[]): [Lch, Lch] {
  const [h] = home as [Lch];
  // The hosts keep theirs while the visitors have one that differs.
  for (const a of away) if (distance(a, h) >= APART) return [a, h];
  const [a] = away as [Lch];
  for (const other of home) if (distance(a, other) >= APART) return [a, other];
  // The same colour through and through: one light, one dark.
  return [[LIGHTEST, a[1], a[2]], [DARKEST, h[1], h[2]]];
}

/** One team's colour on its own, where white reads on it. */
export function teamTone(team: TeamColors): string {
  return paint(choices(team)[0]!);
}

const known = new Map<string, MatchTones>();

/** The colours of `away` and `home` side by side. Worked out once per pair. */
export function matchTones(away: TeamColors, home: TeamColors): MatchTones {
  const id = [away, home].map((t) => `${t.color}/${t.alternateColor}/${t.color || t.alternateColor ? '' : t.displayName}`).join('|');
  let tones = known.get(id);
  if (!tones) {
    const [a, h] = pair(choices(away), choices(home));
    const [, c, hue] = h[1] < GREY && a[1] > h[1] ? a : h;
    tones = { away: paint(a), home: paint(h), seed: flatterSeed({ c, h: hue }) };
    known.set(id, tones);
  }
  return tones;
}
