// @vitest-environment node
/**
 * Design-system rules for class names, checked by reading the source. Only string and template
 * literals count (and CSS outside comments), so a comment that names a banned class is fine.
 *
 * - Selection is the neutral bg-selected fill plus the tick. An amber wash (bg-accent/10,
 *   bg-glass-accent/20 and the like) would make amber mean "selected" on top of "act here" and
 *   "playing".
 * - Focus styles use the focus token (ring-focus, outline-focus). The global focus outline and the
 *   glass swap (GLASS_FOCUS) both work through --color-focus; a ring in the accent misses them.
 *   That covers the split form too: ring-accent next to focus-visible:ring-2 in one class string
 *   or cn() call draws the focus ring in the accent.
 * - Every animate-* utility sits behind motion-safe:, so nothing moves for someone whose system
 *   asks for reduced motion.
 * - The kit (src/ui) and the shell (src/shell) use logical direction utilities (ms-, ps-, start-,
 *   text-start, border-s, rounded-s), so they mirror in right-to-left languages.
 * - border-border, the 3:1 control border, marks controls the user operates (inputs, PIN cells);
 *   containers use the quiet border-edge (ring-edge for a ring), or a card reads as an input. Side,
 *   opacity and ring forms (border-t-border, border-border/60, ring-border) count too. A state
 *   such as hover:border-border is fine; a theme or breakpoint variant (light:, md:) is not. The
 *   files that use it are pinned with their counts.
 * - Bars, ticks and dots use the mark tone (bg-accent-mark). Bare bg-accent is the text tone, a
 *   deep brown in the light theme; the files that still use it are pinned and may not grow.
 * - Switches, checkboxes and radio buttons come from the kit (Switch, Checkbox, RadioGroup), so
 *   they look and behave the same on every screen. That covers the ARIA forms (role="checkbox",
 *   role="radio") as well as the inputs; the two radio-card grids outside the kit are pinned.
 * - The viewport meta (the app's index.html and the phone remote page) never sets maximum-scale or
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

/** The text of every string and template literal under `root`. */
const literals = (root: ts.Node): string[] => literalNodes(root).map((n) => n.text);

const splitWords = (text: string) => text.split(/\s+/).filter(Boolean);

function source(path: string, text: string): Source {
  const code = text.replace(/\r\n/g, '\n');
  if (path.endsWith('.css')) {
    return { path, words: splitWords(code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/[;{}(),]/g, ' ')) };
  }
  const tsx = path.endsWith('.tsx');
  const sf = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, false, tsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  return { path, words: literals(sf).flatMap(splitWords), sf };
}

const SOURCES: readonly Source[] = walk(join(ROOT, 'src'))
  .sort()
  .map((full) => source(relative(ROOT, full).split(sep).join('/'), readFileSync(full, 'utf8')));
const SCRIPTS = SOURCES.filter((s) => s.sf);

/** `md:hover:bg-accent/10` is variants ['md', 'hover'] and base 'bg-accent/10'; a colon inside [] or () does not split. */
function utility(word: string): { variants: string[]; base: string } {
  const variants: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < word.length; i++) {
    const c = word[i];
    if (c === '[' || c === '(') depth++;
    else if ((c === ']' || c === ')') && depth > 0) depth--;
    else if (c === ':' && depth === 0) {
      variants.push(word.slice(start, i));
      start = i + 1;
    }
  }
  return { variants, base: word.slice(start).replace(/^!|!$/g, '') };
}

/** The colour of a bg-* utility that carries an opacity: 'accent' for `bg-accent/10`, '(--color-accent)' for `bg-(--color-accent)/[0.1]`. */
function washColour(base: string): string | undefined {
  if (!base.startsWith('bg-')) return undefined;
  let depth = 0;
  for (let i = 3; i < base.length; i++) {
    const c = base[i];
    if (c === '[' || c === '(') depth++;
    else if ((c === ']' || c === ')') && depth > 0) depth--;
    else if (c === '/' && depth === 0) return base.slice(3, i);
  }
  return undefined;
}

/** Any accent token by name (accent, accent-hover, accent-solid-pressed, glass-accent...) or by its CSS variable. */
const ACCENT_COLOUR = /^(?:glass-)?accent(?:-[a-z]+)*$|--color-(?:glass-)?accent\b/;

function isAccentWash(word: string): boolean {
  const colour = washColour(utility(word).base);
  return colour !== undefined && ACCENT_COLOUR.test(colour);
}

const isFocusVariant = (variants: readonly string[]) => variants.some((v) => v.includes('focus'));

/**
 * What a ring, inset-ring or outline utility sets: its width (which turns it on; `outline-dashed`
 * too), or its colour. Offsets, insets and none/hidden are neither.
 */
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

/** The theme accent as a ring colour, any tone or opacity (ring-accent, outline-accent-mark/50). Not glass-accent, the glass focus tone. */
const isAccentRingColour = (value: string) => /^accent(?:-[a-z]+)*(?:\/.*)?$/.test(value);

function isAccentFocus(word: string): boolean {
  const { variants, base } = utility(word);
  const ring = ringPart(base);
  return isFocusVariant(variants) && ring?.part === 'colour' && isAccentRingColour(ring.value);
}

const CLASS_HELPERS = new Set(['cn', 'clsx', 'twMerge', 'twJoin']);

/**
 * The places one element's classes are written together: a literal, a template, a `+` chain, a
 * cn()/clsx() call, a className attribute. Groups nest; a literal belongs to each group around it.
 */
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
 * The split form of an accent focus ring: an accent ring or outline colour without a focus variant,
 * in a group that turns that ring on under focus (focus-visible:ring-2) and gives it no focus
 * colour of its own. A group that also sets focus-visible:ring-focus is fine: focus repaints it.
 */
function splitAccentFocus(sf: ts.SourceFile): string[] {
  // Every word this flags contains ring-accent or outline-accent; most files have neither.
  if (!/(?:ring|outline)-accent/.test(sf.text)) return [];
  const found = new Map<string, string>();
  for (const group of classGroups(sf)) {
    const words = literalNodes(group).flatMap((n) =>
      splitWords(n.text).map((word, i) => ({ word, key: `${n.pos}:${i}`, ...utility(word) })),
    );
    for (const prop of ['ring', 'inset-ring', 'outline']) {
      const underFocus = words.filter((w) => isFocusVariant(w.variants) && ringPart(w.base)?.prop === prop);
      if (!underFocus.some((w) => ringPart(w.base)?.part === 'width')) continue;
      if (underFocus.some((w) => ringPart(w.base)?.part === 'colour')) continue;
      for (const w of words) {
        const ring = ringPart(w.base);
        if (!isFocusVariant(w.variants) && ring?.prop === prop && ring.part === 'colour' && isAccentRingColour(ring.value)) {
          found.set(w.key, w.word);
        }
      }
    }
  }
  return [...found.values()];
}

function isUnguardedAnimation(word: string): boolean {
  const { variants, base } = utility(word);
  return base.startsWith('animate-') && base !== 'animate-none' && !variants.includes('motion-safe');
}

const PHYSICAL = [
  /^-?(?:m[lr]|p[lr]|scroll-m[lr]|scroll-p[lr]|left|right|inset-[lr])-/,
  /^(?:border|rounded)-[lr](?:-|$)/,
  /^rounded-[tb][lr](?:-|$)/,
  /^(?:text|float|clear)-(?:left|right)$/,
];
const isPhysicalDirection = (word: string) => PHYSICAL.some((re) => re.test(utility(word).base));

/** A variant that shows the class only in a state: hover, press, focus, a group or peer state, an ARIA or data state, a form state. */
const STATE_VARIANT =
  /^(?:hover|active|focus(?:-visible|-within)?|disabled|enabled|checked|indeterminate|invalid|user-invalid|open|placeholder-shown|(?:group|peer)-.+|aria-.+|data-.+)$/;

/** The 3:1 border colour as an edge: any side, an opacity, a ring or an outline. */
const CONTROL_EDGE = /^(?:border(?:-[a-z]{1,2})?|divide(?:-[xy])?|ring|inset-ring|outline)-border(?:\/.+)?$/;

function isControlBorder(word: string): boolean {
  const { variants, base } = utility(word);
  return CONTROL_EDGE.test(base) && !variants.some((v) => STATE_VARIANT.test(v));
}

const isBareAccentFill = (word: string) => utility(word).base === 'bg-accent';

function offenders(sources: readonly Source[], test: (word: string) => boolean): string[] {
  return sources.flatMap((s) => s.words.filter(test).map((w) => `${s.path}: ${w}`));
}

function countPerFile(sources: readonly Source[], test: (word: string) => boolean): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const s of sources) {
    const n = s.words.filter(test).length;
    if (n > 0) counts[s.path] = n;
  }
  return counts;
}

/** How often each `path: finding` occurs. */
function countKeys(files: readonly { path: string; found: readonly string[] }[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const { path, found } of files) {
    for (const f of found) counts[`${path}: ${f}`] = (counts[`${path}: ${f}`] ?? 0) + 1;
  }
  return counts;
}

interface Pin {
  count: number;
  reason: string;
}

/** A file missing from `pins` or above its pin fails; one below its pin asks for the pin to come down. */
function checkPins(counts: Record<string, number>, pins: Record<string, Pin>): string[] {
  const problems: string[] = [];
  for (const [path, n] of Object.entries(counts)) {
    const pin = pins[path];
    if (!pin) problems.push(`${path}: ${n}, not pinned`);
    else if (n > pin.count) problems.push(`${path}: ${n}, pinned at ${pin.count}`);
  }
  for (const [path, pin] of Object.entries(pins)) {
    const n = counts[path] ?? 0;
    if (n < pin.count) problems.push(`${path}: ${n}, pinned at ${pin.count}; lower the pin`);
  }
  return problems;
}

/** Files that draw the 3:1 control border without a state variant. */
const CONTROL_BORDERS: Record<string, Pin> = {
  'src/ui/Field.tsx': { count: 4, reason: 'the kit input, the off switch track, the checkbox and the radio' },
  'src/features/parental/PinField.tsx': { count: 2, reason: 'the empty PIN cell and the keypad keys' },
  'src/features/lists/components/NewListForm.tsx': { count: 1, reason: 'the new list name input' },
  'src/features/lists/dialogs/ManageListsDialog.tsx': { count: 1, reason: 'the rename input' },
  'src/shell/Header.tsx': { count: 2, reason: 'the search slot, drawn as a search field' },
  'src/features/stats/components/DayChart.tsx': { count: 1, reason: 'the chart baseline, a rule rather than a container edge' },
  'src/ui/Segmented.tsx': { count: 1, reason: 'the ring on the segmented control thumb, the selected segment' },
};

/** Files that still paint an indicator in the text tone; each migrates to bg-accent-mark when next touched. */
const BARE_ACCENT_FILLS: Record<string, Pin> = {
  'src/features/parental/PinField.tsx': { count: 2, reason: 'the PIN dot and caret' },
  'src/features/player/components/Controls.tsx': { count: 1, reason: 'the pressed underline on a player button' },
  'src/features/player/components/PlayerSurface.tsx': { count: 1, reason: 'the up-next countdown bar over the video' },
  'src/features/player/components/RadioPlayer.tsx': { count: 1, reason: 'the radio level bars' },
  'src/features/player/components/SeekBar.tsx': { count: 2, reason: 'the seek fill and thumb' },
  'src/features/player/components/ZapBanner.tsx': { count: 2, reason: 'the programme progress bars' },
  'src/features/sources/components/SourceCard.tsx': { count: 1, reason: 'the drop-target line while reordering' },
};

const KIT_ONLY: Record<string, readonly string[]> = { type: ['checkbox', 'radio'], role: ['switch', 'checkbox', 'radio'] };

/**
 * Choice controls drawn outside the kit, keyed by file and attribute. Both are grids of radio cards
 * with a roving tab stop; the kit's RadioGroup draws a dot beside a label, not a card.
 */
const RAW_CHOICE_CONTROLS: Record<string, Pin> = {
  'src/features/live/guide/JumpToDialog.tsx: role="radio"': { count: 1, reason: 'the day chips in the jump-to-day grid' },
  'src/features/settings/sections/AppearanceSection.tsx: role="radio"': { count: 1, reason: 'the accent swatches' },
};

/** JSX `type="checkbox"`, `type={'radio'}`, `role="switch"`, `role="radio"` and the like: controls only the kit may draw. */
function rawChoiceControls(sf: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && node.initializer) {
      const name = node.name.text;
      const banned = KIT_ONLY[name] ?? [];
      for (const value of literals(node.initializer)) if (banned.includes(value)) found.push(`${name}="${value}"`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/** The content of every `<meta name="viewport">` in an HTML page. */
function viewportContents(html: string): string[] {
  return [...html.matchAll(/<meta\b[^>]*>/gi)]
    .map((m) => m[0])
    .filter((tag) => /\bname\s*=\s*["']viewport["']/i.test(tag))
    .map((tag) => /\bcontent\s*=\s*(["'])(.*?)\1/i.exec(tag)?.[2] ?? '');
}

/** The directives in a viewport content string that stop pinch zoom. */
function zoomBlockers(content: string): string[] {
  return content
    .split(/[,;]/)
    .map((d) => (d.split('=')[0] ?? '').trim().toLowerCase())
    .filter((key) => key === 'maximum-scale' || key === 'user-scalable');
}

describe('selection is a neutral fill, never an amber wash', () => {
  it('flags every accent token with an opacity, by name or by variable, under any variant', () => {
    const s = source(
      'src/features/x/Row.tsx',
      `const a = 'bg-accent/10'; const b = <div className="hover:bg-accent-mark/20 bg-accent-solid/[0.08]" />; const c = \`bg-accent/\${n}\`;
       const d = cn('bg-glass-accent/20', 'bg-accent-hover/10 aria-selected:bg-accent-pressed/15 bg-accent-solid-hover/5');
       const e = 'bg-(--color-accent)/10 bg-[var(--color-glass-accent)]/[0.12]';
       // bg-accent/10 in a comment is fine
       const ok = 'bg-selected bg-accent-solid bg-accent-mark bg-glass-accent text-accent/70 bg-white/10 bg-[url(/a/accent.png)]';`,
    );
    expect(offenders([s], isAccentWash).map((o) => o.replace('src/features/x/Row.tsx: ', ''))).toEqual([
      'bg-accent/10',
      'hover:bg-accent-mark/20',
      'bg-accent-solid/[0.08]',
      'bg-accent/',
      'bg-glass-accent/20',
      'bg-accent-hover/10',
      'aria-selected:bg-accent-pressed/15',
      'bg-accent-solid-hover/5',
      'bg-(--color-accent)/10',
      'bg-[var(--color-glass-accent)]/[0.12]',
    ]);
    expect(offenders([source('src/styles/x.css', '.row { @apply bg-accent/15; } /* bg-accent/5 */')], isAccentWash)).toEqual([
      'src/styles/x.css: bg-accent/15',
    ]);
  });

  it('no source file paints an accent wash', () => {
    expect(offenders(SOURCES, isAccentWash)).toEqual([]);
  });
});

describe('focus styles use the focus token', () => {
  it('flags ring-accent and outline-accent under a focus variant, not an accent ring that marks something else', () => {
    const s = source(
      'src/features/x/Chip.tsx',
      `'focus-visible:ring-accent focus:outline-accent-mark group-focus-within:ring-accent/50 focus-visible:ring-focus ring-accent-mark ring-offset-accent'`,
    );
    expect(offenders([s], isAccentFocus)).toEqual([
      'src/features/x/Chip.tsx: focus-visible:ring-accent',
      'src/features/x/Chip.tsx: focus:outline-accent-mark',
      'src/features/x/Chip.tsx: group-focus-within:ring-accent/50',
    ]);
  });

  it('flags an accent ring colour that a focus variant turns on in the same literal, template or cn() call', () => {
    const s = source(
      'src/features/x/Ring.tsx',
      `const a = <button className="ring-accent focus-visible:ring-2" />;
       const b = 'outline-accent focus-visible:outline-2';
       const c = cn('inset-ring-accent-mark/50', on && 'focus:inset-ring-2');
       const d = \`ring-1 ring-accent \${big ? 'focus-within:ring-[3px]' : ''}\`;
       const e = 'light:outline-accent-solid ' + 'focus-visible:outline-dashed';
       // A focus colour of its own repaints the ring; with no focus width the accent ring marks something else.
       const ok1 = cn('focus-visible:ring-2 focus-visible:ring-focus', playing ? 'ring-1 ring-accent-mark ring-inset' : '');
       const ok2 = 'ring-1 ring-accent/70';
       const ok3 = 'ring-2 ring-accent focus:ring-0';
       const ok4 = 'ring-accent-mark focus-visible:outline-2';
       const ok5 = 'ring-glass-accent focus-visible:ring-2';
       const ok6 = cn('focus-visible:ring-2', BASE); const ok7 = 'ring-accent';`,
    );
    expect(splitAccentFocus(s.sf!)).toEqual(['ring-accent', 'outline-accent', 'inset-ring-accent-mark/50', 'ring-accent', 'light:outline-accent-solid']);
  });

  it('no source file draws focus in the accent', () => {
    expect(offenders(SOURCES, isAccentFocus)).toEqual([]);
    expect(SCRIPTS.flatMap((s) => splitAccentFocus(s.sf!).map((w) => `${s.path}: ${w}`))).toEqual([]);
  });
});

describe('animations sit behind motion-safe', () => {
  it('flags an animate-* utility without motion-safe in its variants, and skips comments', () => {
    const s = source(
      'src/features/x/Spinner.tsx',
      `// animate-spin here is only a comment
       const a = <Loader className="animate-spin" />;
       const b = cn('hover:animate-pulse', 'motion-safe:animate-spin motion-safe:hover:animate-pop-in motion-reduce:animate-none');
       const c = \`size-4 \${busy ? '!animate-shimmer' : ''}\`;`,
    );
    expect(offenders([s], isUnguardedAnimation)).toEqual([
      'src/features/x/Spinner.tsx: animate-spin',
      'src/features/x/Spinner.tsx: hover:animate-pulse',
      'src/features/x/Spinner.tsx: !animate-shimmer',
    ]);
  });

  it('no script uses an animate-* utility outside motion-safe', () => {
    expect(offenders(SCRIPTS, isUnguardedAnimation)).toEqual([]);
  });
});

describe('the kit and the shell use logical direction utilities', () => {
  it('flags physical left and right utilities under any variant, and leaves logical ones and plain words alone', () => {
    const s = source(
      'src/ui/Thing.tsx',
      `'ml-2 md:pr-4 -left-1 right-0 rtl:left-0 text-left border-l-2 border-r rounded-l-md rounded-tr-lg inset-l-0 scroll-pl-4'
       + 'ms-2 pe-4 start-0 -end-1 text-start border-s rounded-s-md rounded-lg border-edge left right placement'`,
    );
    expect(offenders([s], isPhysicalDirection).map((o) => o.replace('src/ui/Thing.tsx: ', ''))).toEqual([
      'ml-2',
      'md:pr-4',
      '-left-1',
      'right-0',
      'rtl:left-0',
      'text-left',
      'border-l-2',
      'border-r',
      'rounded-l-md',
      'rounded-tr-lg',
      'inset-l-0',
      'scroll-pl-4',
    ]);
  });

  it('no file in src/ui or src/shell uses a physical direction utility', () => {
    const scope = SCRIPTS.filter((s) => s.path.startsWith('src/ui/') || s.path.startsWith('src/shell/'));
    expect(scope.length).toBeGreaterThan(50);
    expect(offenders(scope, isPhysicalDirection)).toEqual([]);
  });
});

describe('the 3:1 control border is for form controls', () => {
  it('counts border-border in any side, opacity or ring form outside a state variant', () => {
    const counted = 'border-border light:border-border md:border-border border-border/60 border-t-border border-s-border ring-border not-disabled:ring-border';
    const states =
      'hover:border-border group-hover/x:border-border active:border-border focus-visible:border-border aria-selected:border-border data-[state=open]:ring-border md:hover:border-border';
    const other = 'border-edge ring-edge border-border-x text-border bg-border';
    const words = (text: string) => source('src/features/x/Card.tsx', `'${text}'`).words.filter(isControlBorder);
    expect(words(counted)).toEqual(counted.split(' '));
    expect(words(states)).toEqual([]);
    expect(words(other)).toEqual([]);
  });

  it('fails on a file that is not pinned or grows past its pin', () => {
    const card = source('src/features/x/Card.tsx', `<div className="rounded-lg border border-border hover:border-border group-hover/x:border-border" />`);
    expect(countPerFile([card], isControlBorder)).toEqual({ 'src/features/x/Card.tsx': 1 });
    expect(checkPins({ 'src/features/x/Card.tsx': 1 }, CONTROL_BORDERS)).toContain('src/features/x/Card.tsx: 1, not pinned');
    expect(checkPins({ 'src/ui/Field.tsx': 5 }, { 'src/ui/Field.tsx': { count: 4, reason: '' } })).toEqual([
      'src/ui/Field.tsx: 5, pinned at 4',
    ]);
    expect(checkPins({}, { 'src/ui/Field.tsx': { count: 4, reason: '' } })).toEqual(['src/ui/Field.tsx: 0, pinned at 4; lower the pin']);
  });

  it('only the pinned form-control files draw it, no more often than pinned', () => {
    expect(checkPins(countPerFile(SOURCES, isControlBorder), CONTROL_BORDERS)).toEqual([]);
  });
});

describe('indicators use the mark tone', () => {
  it('counts bare bg-accent under any variant, not its tones or opacities', () => {
    const bar = source('src/features/x/Bar.tsx', `'h-1 bg-accent after:bg-accent bg-accent-mark bg-accent-solid bg-accent/10 hover:bg-accent-hover'`);
    expect(countPerFile([bar], isBareAccentFill)).toEqual({ 'src/features/x/Bar.tsx': 2 });
    expect(checkPins({ 'src/features/x/Bar.tsx': 2 }, BARE_ACCENT_FILLS)).toContain('src/features/x/Bar.tsx: 2, not pinned');
    expect(checkPins({ 'src/features/player/components/SeekBar.tsx': 3 }, BARE_ACCENT_FILLS)).toContain(
      'src/features/player/components/SeekBar.tsx: 3, pinned at 2',
    );
  });

  it('bare bg-accent does not spread past the pinned files and counts', () => {
    expect(checkPins(countPerFile(SOURCES, isBareAccentFill), BARE_ACCENT_FILLS)).toEqual([]);
  });
});

describe('switches, checkboxes and radio buttons come from the kit', () => {
  it('flags the checkbox and radio inputs and the switch, checkbox and radio roles in any JSX form', () => {
    const s = source(
      'src/features/x/Form.tsx',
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
        <button role="menuitemradio" />
      </>);`,
    );
    expect(rawChoiceControls(s.sf!)).toEqual([
      'type="checkbox"',
      'type="radio"',
      'role="switch"',
      'type="checkbox"',
      'role="checkbox"',
      'role="radio"',
    ]);
    const counts = countKeys([{ path: 'src/features/x/Form.tsx', found: rawChoiceControls(s.sf!) }]);
    expect(counts['src/features/x/Form.tsx: type="checkbox"']).toBe(2);
    expect(checkPins(counts, RAW_CHOICE_CONTROLS)).toContain('src/features/x/Form.tsx: role="radio": 1, not pinned');
    // A pinned file may not swap its radio card for another raw control.
    expect(checkPins({ 'src/features/live/guide/JumpToDialog.tsx: role="checkbox"': 1 }, RAW_CHOICE_CONTROLS)).toContain(
      'src/features/live/guide/JumpToDialog.tsx: role="checkbox": 1, not pinned',
    );
  });

  it('no TSX file outside src/ui draws its own, past the pinned radio cards', () => {
    const scope = SCRIPTS.filter((s) => s.path.endsWith('.tsx') && !s.path.startsWith('src/ui/'));
    const counts = countKeys(scope.map((s) => ({ path: s.path, found: rawChoiceControls(s.sf!) })));
    expect(checkPins(counts, RAW_CHOICE_CONTROLS)).toEqual([]);
  });
});

describe('the page can be pinch-zoomed', () => {
  it('flags maximum-scale and user-scalable in the viewport meta', () => {
    const html = `<head><meta charset="utf-8"><meta content="width=device-width, maximum-scale=1.0, User-Scalable=no" name="viewport"></head>`;
    expect(viewportContents(html)).toEqual(['width=device-width, maximum-scale=1.0, User-Scalable=no']);
    expect(zoomBlockers('width=device-width, maximum-scale=1.0, User-Scalable=no')).toEqual(['maximum-scale', 'user-scalable']);
    expect(zoomBlockers('width=device-width, initial-scale=1.0')).toEqual([]);
  });

  it('index.html and the phone remote page each have one viewport meta, and it does not block zoom', () => {
    for (const page of ['index.html', 'crates/iptv-core/src/remote/remote-ui/index.html']) {
      const contents = viewportContents(readFileSync(join(ROOT, page), 'utf8'));
      expect(contents, page).toHaveLength(1);
      expect(zoomBlockers(contents[0]!), page).toEqual([]);
    }
  });
});
