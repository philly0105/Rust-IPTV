import { isServiceId, type ServiceId } from '@/api/types';
import type { ServiceBrand, ServiceLayout, ServiceMotion, ServiceTheme } from '../theme';
import { folderOf, isBrandFor, serviceBrand } from './brands';

type ThemeModule = { theme?: unknown };
type ReferenceModule = { referenceTheme?: unknown };

/*
 * Each look is its own lazy chunk (its CSS and fonts come with it), fetched when its tab opens.
 * The reference look is a separate chunk too, fetched only when a look is missing or fails.
 */
const THEME_LOADERS = import.meta.glob<ThemeModule>(['../../services/*/index.tsx', '!../../services/_default/index.tsx']);
const LOOKS = new Map<ServiceId, () => Promise<ThemeModule>>();
for (const [path, load] of Object.entries(THEME_LOADERS)) {
  const id = folderOf(path);
  if (isServiceId(id)) LOOKS.set(id, load);
}

let loadReference: () => Promise<ReferenceModule> = () => import('../../services/_default/index');

/** Tests only: swap the look modules and the reference module. Returns a function that restores them. */
export function setLookLoadersForTest(
  looks: Partial<Record<ServiceId, () => Promise<ThemeModule>>> | null,
  reference?: () => Promise<ReferenceModule>,
): () => void {
  const savedLooks = new Map(LOOKS);
  const savedReference = loadReference;
  if (looks) {
    LOOKS.clear();
    for (const [id, load] of Object.entries(looks)) if (isServiceId(id) && load) LOOKS.set(id, load);
  }
  if (reference) loadReference = reference;
  clearThemeCache();
  return () => {
    LOOKS.clear();
    for (const [id, load] of savedLooks) LOOKS.set(id, load);
    loadReference = savedReference;
    clearThemeCache();
  };
}

/** Used when even the reference chunk cannot load (a dropped connection on the web build). */
const LAST_RESORT_LAYOUT: ServiceLayout = {
  topBar: 'solid',
  navAlign: 'start',
  hero: 'billboard',
  card: 'poster',
  continueCard: 'landscape',
  topRow: 'plain',
  caption: 'always',
};
const LAST_RESORT_MOTION: ServiceMotion = { cardHover: 'lift', heroChange: 'fade', heroDrift: false };

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.find((a) => a === value) ?? fallback;
}

function positive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/** A layout with every field valid: unknown or missing values take the fallback's. */
export function normalizeLayout(value: unknown, fallback: ServiceLayout = LAST_RESORT_LAYOUT): ServiceLayout {
  const v = record(value);
  const rowOrder = Array.isArray(v['rowOrder']) ? v['rowOrder'].filter((r): r is string => typeof r === 'string') : undefined;
  return {
    topBar: oneOf(v['topBar'], ['overlay', 'solid'], fallback.topBar),
    navAlign: oneOf(v['navAlign'], ['start', 'center'], fallback.navAlign),
    hero: oneOf(v['hero'], ['billboard', 'spotlight', 'carousel'], fallback.hero),
    card: oneOf(v['card'], ['poster', 'landscape'], fallback.card),
    continueCard: oneOf(v['continueCard'], ['landscape', 'poster'], fallback.continueCard),
    topRow: oneOf(v['topRow'], ['numbered', 'plain'], fallback.topRow),
    caption: oneOf(v['caption'], ['always', 'hover', 'none'], fallback.caption),
    ...(rowOrder ? { rowOrder } : fallback.rowOrder ? { rowOrder: fallback.rowOrder } : {}),
  };
}

/**
 * A cubic-bezier curve as its four control points, or undefined. The x of both points must lie in
 * 0..1, or the browser and the scripted slide both refuse the curve.
 */
function bezier(value: unknown): readonly [number, number, number, number] | undefined {
  if (!Array.isArray(value) || value.length !== 4) return undefined;
  if (!value.every((n): n is number => typeof n === 'number' && Number.isFinite(n))) return undefined;
  const [x1, y1, x2, y2] = value as [number, number, number, number];
  return x1 >= 0 && x1 <= 1 && x2 >= 0 && x2 <= 1 ? [x1, y1, x2, y2] : undefined;
}

/** Motion with every field valid. */
export function normalizeMotion(value: unknown, fallback: ServiceMotion = LAST_RESORT_MOTION): ServiceMotion {
  const v = record(value);
  const hoverDelayMs = positive(v['hoverDelayMs']) ?? fallback.hoverDelayMs;
  const heroDwellMs = positive(v['heroDwellMs']) ?? fallback.heroDwellMs;
  const pageMs = positive(v['pageMs']) ?? fallback.pageMs;
  const pageEase = bezier(v['pageEase']) ?? fallback.pageEase;
  return {
    cardHover: oneOf(v['cardHover'], ['lift', 'scale', 'glow', 'expand'], fallback.cardHover),
    heroChange: oneOf(v['heroChange'], ['fade', 'slide'], fallback.heroChange),
    heroDrift: typeof v['heroDrift'] === 'boolean' ? v['heroDrift'] : fallback.heroDrift,
    ...(hoverDelayMs !== undefined ? { hoverDelayMs } : {}),
    ...(heroDwellMs !== undefined ? { heroDwellMs } : {}),
    ...(pageMs !== undefined ? { pageMs } : {}),
    ...(pageEase !== undefined ? { pageEase } : {}),
  };
}

/** Keeps only the overrides that are components; a stray value would crash the part that renders it. */
function normalizeComponents(value: unknown): ServiceTheme['components'] {
  const v = record(value);
  const out: Record<string, unknown> = {};
  for (const [key, comp] of Object.entries(v)) {
    if (typeof comp === 'function' || (typeof comp === 'object' && comp !== null && '$$typeof' in comp)) out[key] = comp;
  }
  return Object.keys(out).length ? (out as ServiceTheme['components']) : undefined;
}

/** A look module's export made safe to render for `id`, or null when it is not a look at all. */
export function normalizeTheme(value: unknown, id: ServiceId): ServiceTheme | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = record(value);
  if (v['id'] !== undefined && v['id'] !== id) return null;
  const brand: ServiceBrand = isBrandFor(v['brand'], id) ? v['brand'] : serviceBrand(id);
  const components = normalizeComponents(v['components']);
  const Ident = typeof v['Ident'] === 'function' ? (v['Ident'] as ServiceTheme['Ident']) : undefined;
  return {
    id,
    brand,
    layout: normalizeLayout(v['layout']),
    motion: normalizeMotion(v['motion']),
    ...(components ? { components } : {}),
    ...(Ident ? { Ident } : {}),
  };
}

/** What a look falls back to. Marked so the provider can tell the page it is not the service's own. */
const REFERENCE = new WeakSet<ServiceTheme>();

/** True when `theme` is the reference look standing in for a missing or failing one. */
export function isReferenceTheme(theme: ServiceTheme): boolean {
  return REFERENCE.has(theme);
}

async function referenceFor(id: ServiceId): Promise<ServiceTheme> {
  const brand = serviceBrand(id);
  let theme: ServiceTheme = { id, brand, layout: LAST_RESORT_LAYOUT, motion: LAST_RESORT_MOTION };
  try {
    const mod = await loadReference();
    if (typeof mod.referenceTheme === 'function') {
      const made = normalizeTheme((mod.referenceTheme as (b: ServiceBrand) => unknown)(brand), id);
      if (made) theme = made;
    }
  } catch {
    // The last-resort look above: the app's own dark tokens under the kit's structure.
  }
  REFERENCE.add(theme);
  return theme;
}

const settled = new Map<ServiceId, ServiceTheme>();
const pending = new Map<ServiceId, Promise<ServiceTheme>>();

/** Drops every loaded look (tests, and the loader swap above). */
export function clearThemeCache(): void {
  settled.clear();
  pending.clear();
}

/** The look for `id` when it has already loaded, else undefined. Synchronous, so a revisit paints at once. */
export function peekServiceTheme(id: ServiceId): ServiceTheme | undefined {
  return settled.get(id);
}

/** Loads a look. Never rejects: a missing or failing look resolves to the reference look carrying that service's brand. */
export function loadServiceTheme(id: ServiceId): Promise<ServiceTheme> {
  const done = settled.get(id);
  if (done) return Promise.resolve(done);
  const inFlight = pending.get(id);
  if (inFlight) return inFlight;
  const load = LOOKS.get(id);
  const run = (async (): Promise<ServiceTheme> => {
    if (load) {
      try {
        const mod = await load();
        const theme = normalizeTheme(mod.theme, id);
        if (theme) {
          settled.set(id, theme);
          return theme;
        }
      } catch {
        // A look that throws while loading (a half-built folder, a failed chunk) falls back below.
      }
    }
    const fallback = await referenceFor(id);
    // A missing look stays missing for this session. A failed one is tried again on the next
    // visit, in case its chunk failed on a dropped connection.
    if (!load) settled.set(id, fallback);
    return fallback;
  })();
  pending.set(id, run);
  void run.finally(() => {
    if (pending.get(id) === run) pending.delete(id);
  });
  return run;
}

/** Starts loading a look without waiting (a tab under the pointer). */
export function preloadServiceTheme(id: ServiceId): void {
  void loadServiceTheme(id);
}
