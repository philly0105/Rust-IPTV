// @vitest-environment node
/**
 * Design-system class rules, read from the source. Only string and template literals count (in CSS,
 * code outside comments), so a comment may name a banned class.
 *
 * - Selection is the neutral bg-selected fill plus the tick, never an accent wash (bg-accent/10,
 *   bg-glass-accent/20): amber already means "act here" and "playing".
 * - Focus styles use the focus token, never the accent, also when the accent colour and the focus
 *   width sit apart in one class string or cn() call: the focus outline and GLASS_FOCUS work through
 *   --color-focus. A ring, outline or border drawn under focus takes the token itself, and so does a
 *   ring that only a focus width turns on; a glass control gets the glass accent by pointing the
 *   token at it (GLASS_FOCUS), and the few that name another colour are pinned with their reasons.
 * - Every animate-* utility sits behind motion-safe:, so nothing moves when the system asks for
 *   reduced motion.
 * - The kit (src/ui) and the shell (src/shell) use logical direction utilities (ms-, ps-, start-,
 *   text-start, border-s, rounded-s), so they mirror in right-to-left languages.
 * - border-border, the 3:1 control border, is for form controls; a container takes border-edge, or it
 *   reads as an input. A state (hover:border-border) is fine; the files that draw it are pinned.
 * - Bars, ticks and dots use the mark tone (bg-accent-mark). Bare bg-accent is the text tone, deep
 *   brown in the light theme, and may not spread past its pinned files and counts.
 * - Switches, checkboxes and radio buttons, as inputs or ARIA roles, come from the kit so they look
 *   and behave the same everywhere; the two radio-card grids outside it are pinned.
 * - The viewport meta of index.html and the phone remote page never sets maximum-scale or
 *   user-scalable, which block pinch zoom.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..');

interface Source {
  /** Repo-relative, forward slashes. */
  path: string;
  /** Whitespace-separated words of every string and template literal (CSS: of the code). */
  words: string[];
  /** The parsed file, for TS and TSX. */
  sf?: ts.SourceFile;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'test' && entry.name !== '__tests__') walk(full, out);
    } else if (/\.(tsx?|css)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out;
}

type Literal = ts.StringLiteralLike | ts.TemplateHead | ts.TemplateMiddle | ts.TemplateTail;

/** Every string literal and template part under `root`, in source order. */
function literalNodes(root: ts.Node): Literal[] {
  const out: Literal[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      out.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return out;
}

const literals = (root: ts.Node): string[] => literalNodes(root).map((n) => n.text);
const splitWords = (text: string) => text.split(/\s+/).filter(Boolean);

function source(path: string, text: string): Source {
  const code = text.replace(/\r\n/g, '\n');
  if (path.endsWith('.css')) {
    return { path, words: splitWords(code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/[;{}(),]/g, ' ')) };
  }
  const sf = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, false, path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  return { path, words: literals(sf).flatMap(splitWords), sf };
}

const SOURCES: readonly Source[] = walk(join(ROOT, 'src'))
  .sort()
  .map((full) => source(relative(ROOT, full).split(sep).join('/'), readFileSync(full, 'utf8')));
const SCRIPTS = SOURCES.filter((s) => s.sf);

/** The words of a TSX snippet that `test` flags. */
const flagged = (code: string, test: (word: string) => boolean) => source('src/x/X.tsx', code).words.filter(test);

/** Splits at `sep` outside [] and (): `md:bg-[url(a:b)]` gives ['md', 'bg-[url(a:b)]']. */
function splitTop(text: string, sep: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '[' || c === '(') depth++;
    else if ((c === ']' || c === ')') && depth > 0) depth--;
    else if (c === sep && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/** `md:hover:bg-accent/10` is variants ['md', 'hover'] and base 'bg-accent/10'. */
function utility(word: string): { variants: string[]; base: string } {
  const variants = splitTop(word, ':');
  return { variants, base: variants.pop()!.replace(/^!|!$/g, '') };
}

/** Any accent token by name (accent, accent-hover, accent-solid-pressed, glass-accent...) or by its CSS variable. */
const ACCENT_COLOUR = /^(?:glass-)?accent(?:-[a-z]+)*$|--color-(?:glass-)?accent\b/;

function isAccentWash(word: string): boolean {
  const [colour, ...opacity] = splitTop(utility(word).base, '/');
  return colour!.startsWith('bg-') && opacity.length > 0 && ACCENT_COLOUR.test(colour!.slice(3));
}

/**
 * A variant that shows the class under focus. A negated one shows it without: not-focus,
 * group-not-focus-within/x, not-[:focus], [&:not(:focus-within)>input].
 */
const isUnderFocus = (variant: string) => variant.includes('focus') && !/:not\([^)]*focus|(?:^|-)not-.*focus/.test(variant);
const isFocusVariant = (variants: readonly string[]) => variants.some(isUnderFocus);

/** What a ring, inset-ring or outline utility sets: its width (outline-dashed too), or its colour. Offsets, insets and none are neither. */
function ringPart(base: string): { prop: string; part: 'width' | 'colour'; value: string } | undefined {
  const m = /^(inset-ring|ring|outline)(?:-(.+))?$/.exec(base);
  if (!m) return undefined;
  const prop = m[1]!;
  const value = m[2] ?? '';
  // ring-0 turns the ring off rather than on.
  if (value === '0' || /^(?:offset|inset|none|hidden)(?:-|$)/.test(value)) return undefined;
  const width = value === '' || /^\d+$|^\[\d|^\(length:/.test(value) || (prop === 'outline' && /^(?:solid|dashed|dotted|double)$/.test(value));
  return { prop, part: width ? 'width' : 'colour', value };
}

/** The theme accent as a ring colour, any tone, opacity or variable form. Not glass-accent, the glass focus tone. */
const isAccentRingColour = (value: string) => /^accent(?:-[a-z]+)*(?:\/.*)?$|--color-accent\b/.test(value);

function isAccentFocus(word: string): boolean {
  const { variants, base } = utility(word);
  const ring = ringPart(base);
  return isFocusVariant(variants) && ring?.part === 'colour' && isAccentRingColour(ring.value);
}

const CLASS_HELPERS = new Set(['cn', 'clsx', 'twMerge', 'twJoin']);

/** Where one element's classes are written together: a literal, a template, a `+` chain, a cn() call, a className attribute. */
function classGroups(sf: ts.SourceFile): ts.Node[] {
  const groups: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isStringLiteralLike(node) ||
      ts.isTemplateExpression(node) ||
      (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) ||
      (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && CLASS_HELPERS.has(node.expression.text)) ||
      (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && /class(?:Name)?$/i.test(node.name.text))
    ) {
      groups.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return groups;
}

/**
 * The split form: a ring or outline colour without a focus variant, in a group that turns that ring
 * on under focus (focus-visible:ring-2) and gives it no focus colour of its own. Returns the colour
 * words whose colour `isBad` flags.
 */
function splitFocusColours(sf: ts.SourceFile, isBad: (colour: string) => boolean): string[] {
  // Only a word that sets a ring or outline under a focus variant turns one on, so a file without one has nothing to find.
  if (!/focus\S*:!?(?:inset-)?(?:ring|outline)/.test(sf.text)) return [];
  const found = new Map<string, string>();
  for (const group of classGroups(sf)) {
    const words = literalNodes(group).flatMap((n) => splitWords(n.text).map((word, i) => ({ word, key: `${n.pos}:${i}`, ...utility(word) })));
    for (const prop of ['ring', 'inset-ring', 'outline']) {
      const underFocus = words.filter((w) => isFocusVariant(w.variants) && ringPart(w.base)?.prop === prop);
      if (!underFocus.some((w) => ringPart(w.base)?.part === 'width') || underFocus.some((w) => ringPart(w.base)?.part === 'colour')) continue;
      for (const w of words) {
        const ring = ringPart(w.base);
        if (!isFocusVariant(w.variants) && ring?.prop === prop && ring.part === 'colour' && isBad(ring.value)) found.set(w.key, w.word);
      }
    }
  }
  return [...found.values()];
}

/** The colour a ring, inset ring, outline or border utility sets. Widths, styles, offsets and none set none. */
function edgeColour(base: string): string | undefined {
  const ring = ringPart(base);
  if (ring) return ring.part === 'colour' ? ring.value : undefined;
  // A bare side (border-t, border-bs) is that side's width, not a colour named t or bs.
  const value = /^border(?:-(?:bs|be|[xytrblse]))?(?:-(.+))?$/.exec(base)?.[1];
  if (value === undefined || /^(?:\d|\[\d|\(length:|(?:solid|dashed|dotted|double|hidden|none|collapse|separate)$|spacing)/.test(value)) return undefined;
  return value;
}

/** The focus token as a colour: by name, with an opacity, or by its variable. */
const isFocusToken = (colour: string) => /^focus(?:\/.+)?$|--color-focus(?![\w-])/.test(colour);
const isOffToken = (colour: string) => !isFocusToken(colour);

/** A ring, outline or border under focus in a colour of its own rather than the focus token. */
function isOffTokenFocus(word: string): boolean {
  const { variants, base } = utility(word);
  const colour = edgeColour(base);
  return colour !== undefined && isFocusVariant(variants) && isOffToken(colour);
}

function isUnguardedAnimation(word: string): boolean {
  const { variants, base } = utility(word);
  return base.startsWith('animate-') && base !== 'animate-none' && !variants.includes('motion-safe');
}

const PHYSICAL = [
  // A Tailwind value follows, so prose such as right-to-left or pl-PL is not a utility.
  /^-?(?:m[lr]|p[lr]|scroll-m[lr]|scroll-p[lr]|left|right|inset-[lr])-(?:\d|px|auto|full|\[|\()/,
  /^(?:border|rounded)-[lr](?:-|$)/,
  /^rounded-[tb][lr](?:-|$)/,
  /^(?:text|float|clear)-(?:left|right)$/,
];
const isPhysicalDirection = (word: string) => PHYSICAL.some((re) => re.test(utility(word).base));

/** A variant that shows the class only in a state: hover, press, focus, a group or peer state, an ARIA or data state, a form state. */
const STATE_VARIANT =
  /^(?:hover|active|focus(?:-visible|-within)?|disabled|enabled|checked|indeterminate|invalid|user-invalid|open|placeholder-shown|(?:group|peer)-.+|aria-.+|data-.+)$/;

/** The 3:1 border colour as an edge: any side, an opacity, a ring, an outline or a divider. */
const CONTROL_EDGE = /^(?:border(?:-[a-z]{1,2})?|divide(?:-[xy])?|ring|inset-ring|outline)-border(?:\/.+)?$/;

function isControlBorder(word: string): boolean {
  const { variants, base } = utility(word);
  return CONTROL_EDGE.test(base) && !variants.some((v) => STATE_VARIANT.test(v));
}

const isBareAccentFill = (word: string) => utility(word).base === 'bg-accent';

const offenders = (sources: readonly Source[], test: (word: string) => boolean) =>
  sources.flatMap((s) => s.words.filter(test).map((w) => `${s.path}: ${w}`));

function tally(keys: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const k of keys) counts[k] = (counts[k] ?? 0) + 1;
  return counts;
}

const perFile = (sources: readonly Source[], test: (word: string) => boolean) => tally(sources.flatMap((s) => s.words.filter(test).map(() => s.path)));

/** A key missing from `pins` or above its pin fails; one below its pin asks for the pin to come down. */
function checkPins(counts: Record<string, number>, pins: Record<string, number>): string[] {
  const problems: string[] = [];
  for (const [key, n] of Object.entries(counts)) {
    if (pins[key] === undefined) problems.push(`${key}: ${n}, not pinned`);
    else if (n > pins[key]) problems.push(`${key}: ${n}, pinned at ${pins[key]}`);
  }
  for (const [key, pin] of Object.entries(pins)) {
    if ((counts[key] ?? 0) < pin) problems.push(`${key}: ${counts[key] ?? 0}, pinned at ${pin}; lower the pin`);
  }
  return problems;
}

/** Files that draw the 3:1 control border outside a state variant. */
const CONTROL_BORDERS: Record<string, number> = {
  'src/ui/Field.tsx': 4, // the kit input, the off switch track, the checkbox and the radio
  'src/features/parental/PinField.tsx': 2, // the empty PIN cell and the keypad keys
  'src/features/lists/components/NewListForm.tsx': 1, // the new list name input
  'src/features/lists/dialogs/ManageListsDialog.tsx': 1, // the rename input
  'src/shell/Header.tsx': 2, // the search slot, drawn as a search field
  'src/features/stats/components/DayChart.tsx': 1, // the chart baseline, a rule rather than a container edge
  'src/ui/Segmented.tsx': 1, // the ring on the selected segment
};

/** Files that still paint an indicator in the text tone; each moves to bg-accent-mark when next touched. */
const BARE_ACCENT_FILLS: Record<string, number> = {
  'src/features/parental/PinField.tsx': 2, // the PIN dot and caret
  'src/features/player/components/Controls.tsx': 1, // the pressed underline on a player button
  'src/features/player/components/PlayerSurface.tsx': 1, // the up-next countdown bar
  'src/features/player/components/RadioPlayer.tsx': 1, // the radio level bars
  'src/features/player/components/SeekBar.tsx': 2, // the seek fill and thumb
  'src/features/player/components/ZapBanner.tsx': 2, // the programme progress bars
  'src/features/sources/components/SourceCard.tsx': 1, // the drop-target line while reordering
};

/**
 * Focus drawn in a colour other than the focus token, each for a reason. A new glass control takes
 * GLASS_FOCUS (src/ui/focus.ts), which points the token at the glass accent, instead of a pin here.
 */
const OFF_TOKEN_FOCUS: Record<string, number> = {
  // The wall's own buttons over video ring in the glass accent, the colour GLASS_FOCUS gives the kit's
  // glass controls beside them (the layout picker, the panels' buttons). Glass stays dark in every
  // theme, and the theme's focus colour is a deep shade in light that does not read on it.
  'src/features/multiview/styles.ts: focus-visible:ring-glass-accent': 1, // GLASS_BUTTON: the tile tools and the floating toolbar
  'src/features/multiview/components/WallToolbar.tsx: focus-visible:ring-glass-accent': 1, // the volume slider over the wall
  'src/features/multiview/components/Tile.tsx: focus-visible:ring-[color:var(--color-glass-accent,#f5b544)]': 1, // the sound-blocked pill
  // The tile itself: a white ring inside a dark band, so its focus never reads as the amber tally of
  // the tile with sound, and a tile with both shows both.
  'src/features/multiview/components/Tile.tsx: focus-visible:outline-[color:var(--color-on-glass,#f4f6fa)]': 1,
};

const KIT_ONLY: Record<string, readonly string[]> = { type: ['checkbox', 'radio'], role: ['switch', 'checkbox', 'radio'] };

/** Choice controls drawn outside the kit: roving grids of radio cards, which the kit's dot-and-label RadioGroup does not draw. */
const RAW_CHOICE_CONTROLS: Record<string, number> = {
  'src/features/live/guide/JumpToDialog.tsx: role="radio"': 1, // the day chips
  'src/features/settings/sections/AppearanceSection.tsx: role="radio"': 1, // the accent swatches
};

/** JSX `type="checkbox"`, `type={'radio'}`, `role="switch"` and the like: controls only the kit may draw. */
function rawChoiceControls(sf: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && node.initializer) {
      const banned = KIT_ONLY[node.name.text] ?? [];
      for (const value of literals(node.initializer)) if (banned.includes(value)) found.push(`${node.name.text}="${value}"`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/** Every `<meta name="viewport">` tag in an HTML page. */
const viewportMetas = (html: string) =>
  [...html.matchAll(/<meta\b[^>]*>/gi)].map((m) => m[0]).filter((tag) => /\bname\s*=\s*["']?viewport\b/i.test(tag));

/** The directives in a viewport meta that stop pinch zoom. */
const zoomBlockers = (tag: string) => [...tag.toLowerCase().matchAll(/maximum-scale|user-scalable/g)].map((m) => m[0]);

describe('selection is a neutral fill, never an amber wash', () => {
  it('flags every accent token with an opacity, by name or by variable, under any variant', () => {
    const bad =
      'bg-accent/10 hover:bg-accent-mark/20 bg-accent-solid/[0.08] aria-selected:bg-accent-pressed/15 bg-glass-accent/20 bg-(--color-accent)/10 bg-[var(--color-glass-accent)]/[0.12]';
    expect(flagged(`cn('${bad}')`, isAccentWash)).toEqual(bad.split(' '));
    expect(flagged(`'bg-selected bg-accent-solid bg-glass-accent text-accent/70 bg-white/10 bg-[url(/a/accent.png)]'`, isAccentWash)).toEqual([]);
    expect(flagged('const c = `bg-accent/${n}`; // bg-accent/10 in a comment', isAccentWash)).toEqual(['bg-accent/']);
    expect(source('src/styles/x.css', '.row { @apply bg-accent/15; } /* bg-accent/5 */').words.filter(isAccentWash)).toEqual(['bg-accent/15']);
  });

  it('no source file paints an accent wash', () => {
    expect(offenders(SOURCES, isAccentWash)).toEqual([]);
  });
});

describe('focus styles use the focus token', () => {
  it('flags an accent ring under a focus variant, and an accent ring that a focus variant turns on in the same group', () => {
    const direct = 'focus-visible:ring-accent focus:outline-accent-mark group-focus-within:ring-accent/50 focus-visible:ring-(--color-accent)';
    expect(flagged(`'${direct} focus-visible:ring-focus ring-accent-mark ring-offset-accent'`, isAccentFocus)).toEqual(direct.split(' '));

    const s = source(
      'src/x/X.tsx',
      `const a = <button className="ring-accent focus-visible:ring-2" />;
       const c = cn('inset-ring-accent-mark/50', on && 'focus:inset-ring-2');
       const d = \`ring-1 ring-accent \${big ? 'focus-within:ring-[3px]' : ''}\`;
       const e = 'light:outline-accent-solid ' + 'focus-visible:outline-dashed';
       // A focus colour of its own repaints the ring; with no focus width the accent ring marks something else.
       const ok1 = cn('focus-visible:ring-2 focus-visible:ring-focus', playing ? 'ring-1 ring-accent-mark' : '');
       const ok2 = 'ring-2 ring-accent focus:ring-0';
       const ok3 = 'ring-accent-mark focus-visible:outline-2';
       const ok4 = 'ring-glass-accent focus-visible:ring-2';
       const ok5 = cn('focus-visible:ring-2', BASE); const ok6 = 'ring-accent';`,
    );
    expect(splitFocusColours(s.sf!, isAccentRingColour)).toEqual(['ring-accent', 'inset-ring-accent-mark/50', 'ring-accent', 'light:outline-accent-solid']);
  });

  it('no source file draws focus in the accent', () => {
    expect(offenders(SOURCES, isAccentFocus)).toEqual([]);
    expect(SCRIPTS.flatMap((s) => splitFocusColours(s.sf!, isAccentRingColour).map((w) => `${s.path}: ${w}`))).toEqual([]);
  });

  it('flags a ring, outline or border colour under focus other than the focus token, also when only the width is under focus', () => {
    const bad =
      'focus-visible:ring-glass-accent focus:outline-white group-focus-within:border-s-danger focus-within:border-be-white ' +
      'focus-visible:inset-ring-[color:var(--color-on-glass)] has-[:focus-visible]:ring-fg/50';
    // Widths and styles on any side, and negated variants, which show the class without focus.
    const ok =
      'focus-visible:ring-focus focus-visible:ring-focus/60 focus-visible:ring-(--color-focus) focus-visible:border-focus focus-visible:border-bs-focus focus-visible:ring-2 ' +
      'focus-visible:outline-solid focus-visible:border-dashed focus-visible:border-b focus-visible:border-bs focus-visible:ring-offset-surface ring-white ' +
      '[&:not(:focus-within)>input]:border-transparent not-focus-visible:ring-transparent group-not-focus-within/x:ring-white not-[:focus]:outline-white';
    expect(flagged(`'${bad} ${ok}'`, isOffTokenFocus)).toEqual(bad.split(' '));

    const s = source(
      'src/x/X.tsx',
      `const a = 'ring-white focus-visible:ring-2';
       const b = cn('inset-ring-[color:var(--color-on-glass)]', on && 'focus:inset-ring-2');
       const c = <i className="outline-glass-accent focus-visible:!outline-dashed" />;
       // The token itself, a focus colour that repaints the ring, a focus width on another edge, a negated width.
       const ok1 = 'ring-focus focus-visible:ring-2';
       const ok2 = 'ring-white focus-visible:ring-2 focus-visible:ring-focus';
       const ok3 = 'ring-white focus-visible:outline-2';
       const ok4 = 'ring-white not-focus-visible:ring-2';`,
    );
    expect(splitFocusColours(s.sf!, isOffToken)).toEqual(['ring-white', 'inset-ring-[color:var(--color-on-glass)]', 'outline-glass-accent']);
    expect(splitFocusColours(source('src/x/X.tsx', `'ring-white focus-visible:!ring-2'`).sf!, isOffToken)).toEqual(['ring-white']);
  });

  it('no source file draws focus in a colour of its own, past the pinned glass and tile rings', () => {
    const split = SCRIPTS.flatMap((s) => splitFocusColours(s.sf!, isOffToken).map((w) => `${s.path}: ${w}`));
    expect(checkPins(tally([...offenders(SOURCES, isOffTokenFocus), ...split]), OFF_TOKEN_FOCUS)).toEqual([]);
  });
});

describe('animations sit behind motion-safe', () => {
  it('flags an animate-* utility without motion-safe in its variants', () => {
    const bad = 'animate-spin hover:animate-pulse !animate-shimmer motion-reduce:animate-spin';
    expect(flagged(`cn('${bad} motion-safe:animate-spin motion-safe:hover:animate-pop-in motion-reduce:animate-none')`, isUnguardedAnimation)).toEqual(
      bad.split(' '),
    );
  });

  it('no script uses an animate-* utility outside motion-safe', () => {
    expect(offenders(SCRIPTS, isUnguardedAnimation)).toEqual([]);
  });
});

describe('the kit and the shell use logical direction utilities', () => {
  it('flags physical left and right utilities under any variant, and leaves logical ones and prose alone', () => {
    const bad = 'ml-2 md:pr-4 -left-1 right-(--x) rtl:left-1/2 text-left border-l-2 border-r rounded-l-md rounded-tr-lg inset-l-0 scroll-pl-4 -mr-px';
    expect(flagged(`'${bad}'`, isPhysicalDirection)).toEqual(bad.split(' '));
    expect(flagged(`'ms-2 pe-4 start-0 -end-1 text-start border-s rounded-s-md rounded-lg left right right-to-left pl-PL'`, isPhysicalDirection)).toEqual([]);
  });

  it('no file in src/ui or src/shell uses a physical direction utility', () => {
    const scope = SCRIPTS.filter((s) => s.path.startsWith('src/ui/') || s.path.startsWith('src/shell/'));
    expect(scope.length).toBeGreaterThan(50);
    expect(offenders(scope, isPhysicalDirection)).toEqual([]);
  });
});

describe('the 3:1 control border is for form controls', () => {
  it('counts border-border in any side, opacity, ring or divider form outside a state variant', () => {
    const counted = 'border-border light:border-border md:border-border border-border/60 border-t-border border-s-border ring-border not-disabled:ring-border divide-border';
    expect(flagged(`'${counted}'`, isControlBorder)).toEqual(counted.split(' '));
    const states = 'hover:border-border group-hover/x:border-border active:border-border focus-visible:border-border aria-selected:border-border data-[state=open]:ring-border md:hover:border-border';
    expect(flagged(`'${states} border-edge ring-edge border-border-x text-border bg-border'`, isControlBorder)).toEqual([]);
    expect(checkPins({ 'a.tsx': 1, 'b.tsx': 5 }, { 'b.tsx': 4, 'c.tsx': 2 })).toEqual([
      'a.tsx: 1, not pinned',
      'b.tsx: 5, pinned at 4',
      'c.tsx: 0, pinned at 2; lower the pin',
    ]);
  });

  it('only the pinned form-control files draw it, no more often than pinned', () => {
    expect(checkPins(perFile(SOURCES, isControlBorder), CONTROL_BORDERS)).toEqual([]);
  });
});

describe('indicators use the mark tone', () => {
  it('counts bare bg-accent under any variant, not its tones or opacities', () => {
    expect(flagged(`'h-1 bg-accent after:bg-accent bg-accent-mark bg-accent-solid bg-accent/10 hover:bg-accent-hover'`, isBareAccentFill)).toEqual([
      'bg-accent',
      'after:bg-accent',
    ]);
  });

  it('bare bg-accent does not spread past the pinned files and counts', () => {
    expect(checkPins(perFile(SOURCES, isBareAccentFill), BARE_ACCENT_FILLS)).toEqual([]);
  });
});

describe('switches, checkboxes and radio buttons come from the kit', () => {
  it('flags the checkbox and radio inputs and the switch, checkbox and radio roles in any JSX form', () => {
    const s = source(
      'src/x/X.tsx',
      `const f = (multi: boolean, on: boolean) => (<>
        <input type="checkbox" />
        <input type={'radio'} />
        <button role="switch" aria-checked />
        <input type={multi ? 'checkbox' : 'text'} />
        <div role="checkbox" aria-checked={on} />
        <div role={'radio'} aria-checked={on} />
        <input type="text" />
        <div role="radiogroup" />
        <button role="menuitemcheckbox" />
      </>);`,
    );
    expect(rawChoiceControls(s.sf!)).toEqual(['type="checkbox"', 'type="radio"', 'role="switch"', 'type="checkbox"', 'role="checkbox"', 'role="radio"']);
  });

  it('no TSX file outside src/ui draws its own, past the pinned radio cards', () => {
    const scope = SCRIPTS.filter((s) => s.path.endsWith('.tsx') && !s.path.startsWith('src/ui/'));
    const found = scope.flatMap((s) => rawChoiceControls(s.sf!).map((f) => `${s.path}: ${f}`));
    expect(checkPins(tally(found), RAW_CHOICE_CONTROLS)).toEqual([]);
  });
});

describe('the page can be pinch-zoomed', () => {
  it('flags maximum-scale and user-scalable in the viewport meta', () => {
    const html = `<head><meta charset="utf-8"><meta content='width=device-width, maximum-scale=1.0, User-Scalable=no' name=viewport></head>`;
    expect(viewportMetas(html).map(zoomBlockers)).toEqual([['maximum-scale', 'user-scalable']]);
    expect(zoomBlockers('<meta name="viewport" content="width=device-width, initial-scale=1.0">')).toEqual([]);
  });

  it('index.html and the phone remote page each have one viewport meta, and it does not block zoom', () => {
    for (const page of ['index.html', 'crates/iptv-core/src/remote/remote-ui/index.html']) {
      const metas = viewportMetas(readFileSync(join(ROOT, page), 'utf8'));
      expect(metas, page).toHaveLength(1);
      expect(zoomBlockers(metas[0]!), page).toEqual([]);
    }
  });
});
