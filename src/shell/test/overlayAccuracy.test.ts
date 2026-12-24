import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MAX_TILES } from '@/features/multiview/layout';
import { SEEK_STEP } from '@/features/player/usePlaybackShortcuts';

import { DOCUMENTED_SHORTCUTS, SHORTCUT_AREA_KEYS, groupShortcuts, shortcutHaystack, shortcutReference } from '../ShortcutOverlay';
import { normalizeCombo } from '../shortcuts';

const ROOT = join(__dirname, '..', '..', '..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
const combosIn = (src: string) => [...src.matchAll(/useShortcut\(\s*'([^']+)'/g)].map((m) => normalizeCombo(m[1]!));

describe('shortcut overlay accuracy', () => {
  const documented = new Set(DOCUMENTED_SHORTCUTS.map((d) => normalizeCombo(d.combo)));

  it('documents every playback shortcut the player binds', () => {
    const bound = combosIn(read('src/features/player/usePlaybackShortcuts.ts'));
    expect(bound.length).toBeGreaterThan(8);
    for (const c of bound) expect(documented, `overlay documents ${c}`).toContain(c);
  });

  it('documents every global shell shortcut and the Live TV ones', () => {
    const bound = [...combosIn(read('src/shell/ShellLayout.tsx')), 'mod+b', 'digit', '/'];
    for (const c of bound) expect(documented, `overlay documents ${c}`).toContain(c);
  });

  it('documents every combo any source file binds through the registry', () => {
    // Walks all of src, so a shortcut added anywhere fails here until the overlay lists it.
    const files: string[] = [];
    const walk = (rel: string) => {
      for (const e of readdirSync(join(ROOT, rel), { withFileTypes: true })) {
        const child = `${rel}/${e.name}`;
        if (e.isDirectory()) {
          if (e.name !== 'test' && e.name !== 'node_modules') walk(child);
        } else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) files.push(child);
      }
    };
    walk('src');
    const bound = new Map<string, string>();
    for (const f of files) {
      const src = read(f);
      for (const m of src.matchAll(/(?:useShortcut|shortcutRegistry\.register)\(\s*'([^']+)'/g)) bound.set(normalizeCombo(m[1]!), f);
    }
    expect(bound.size).toBeGreaterThan(20);
    for (const [c, f] of bound) expect(documented, `${f}: ${c}`).toContain(c);
  });

  it('documents the keys the channel list, seek bar and library rows handle themselves', () => {
    const has = (combo: string, area: string) => DOCUMENTED_SHORTCUTS.some((d) => d.combo === combo && d.area === area);
    for (const c of ['s', 'shift+f10', 'contextmenu']) expect(has(c, 'Live'), c).toBe(true);
    for (const c of ['pageup', 'pagedown', 'home', 'end']) expect(has(c, 'Seek bar'), c).toBe(true);
    for (const c of ['home', 'end', 'pageup', 'pagedown', 'delete', 'arrowleft']) expect(has(c, 'Dialogs and lists'), c).toBe(true);
    expect(has('n', 'Playback')).toBe(true);
    // Run 3 C6: the screenshot key sits under Playback beside the Live, Multi-view and VOD uses of `s`.
    expect(DOCUMENTED_SHORTCUTS.some((d) => d.combo === 's' && d.area === 'Playback' && d.descKey === 'player:screenshot')).toBe(true);
  });

  it('documents the Streaming keys the frame and a focused card handle themselves', () => {
    const has = (combo: string, descKey: string) => DOCUMENTED_SHORTCUTS.some((d) => d.combo === combo && d.area === 'Streaming' && d.descKey === descKey);
    expect(has('digit', 'scStreamingTab')).toBe(true);
    expect(has('escape', 'scStreamingExit')).toBe(true);
    // Space opens an expanding card's preview (the kit's preview host), and nothing on the card says so.
    expect(has('space', 'scStreamingPreview')).toBe(true);
  });

  it("documents the guide grid's own keys and Home's rail jumps under their areas (a11y-keyboard-10)", () => {
    const has = (combo: string, area: string) => DOCUMENTED_SHORTCUTS.some((d) => d.combo === combo && d.area === area);
    for (const c of ['arrowup', 'arrowleft', 'pageup', 'home', 'mod+home', 'end', 'enter', 'shift+f10', 'contextmenu']) expect(has(c, 'Guide'), c).toBe(true);
    for (const c of ['arrowup', 'arrowdown']) expect(has(c, 'Home'), c).toBe(true);
    expect(SHORTCUT_AREA_KEYS['Home']).toBeDefined();
    // The guide's grid keys are read from the grid's own handler.
    const grid = read('src/features/live/components/EpgGridPage.tsx');
    for (const key of ["'PageDown'", "'Home'", "'End'", 'e.ctrlKey || e.metaKey', "'ContextMenu'"]) expect(grid).toContain(key);
  });

  it('documents every key the multi-view wall handles on a focused tile, saying what each does', () => {
    // The wall reads keys in its own onKeyDown switch and the tile is a native button, so none of
    // these reach useShortcut: the registry walk above never sees them, and a key added there
    // would work but be missing from the ? overlay. Keys are grouped by the code that runs them.
    const wall = read('src/features/multiview/useWallKeyboard.ts');
    // e.key is ' ' for Space, which normalizeCombo trims away to an empty name.
    const keyName = (key: string) => (key === ' ' ? 'space' : normalizeCombo(key));
    const handled = new Map<string, { group: string; action?: string }>();
    const cases = wall.slice(wall.indexOf('switch (e.key) {'));
    for (const [i, m] of [...cases.matchAll(/((?:case '[^']+':\s*)+)([\s\S]*?)(?=case '|default:|$)/g)].entries()) {
      const action = m[2]!.includes('.focus()') ? 'focus' : /\b(on[A-Z]\w*)\(/.exec(m[2]!)?.[1];
      for (const k of m[1]!.matchAll(/case '([^']+)'/g)) handled.set(keyName(k[1]!), { group: `case ${i}`, action });
    }
    for (const m of wall.matchAll(/e\.key === '([^']+)'/g)) {
      const k = keyName(m[1]!);
      if (!handled.has(k)) handled.set(k, { group: k });
    }
    // Arrows go through directionOf, and the wall moves focus to the neighbouring tile that lies
    // that way. That is a different job from Home and End, which also move focus.
    expect(wall).toContain('directionOf(e.key)');
    const layout = read('src/features/multiview/layout.ts');
    const directionOf = layout.slice(layout.indexOf('export function directionOf'));
    for (const m of directionOf.slice(0, directionOf.indexOf('\n}\n')).matchAll(/case '([^']+)'/g)) {
      handled.set(normalizeCombo(m[1]!), { group: 'arrows', action: 'neighbour' });
    }
    // The tile's focus target is a native button, so Enter and Space run its click handler, unless
    // the wall handles the key itself: its keydown calls preventDefault, which cancels the click.
    const tile = read('src/features/multiview/components/Tile.tsx');
    const main = /<button\b(?:(?!<button\b|\/>)[\s\S])*?data-slot-focus(?:(?!\/>)[\s\S])*?onClick=\{(\w+)\}/.exec(tile);
    if (main) {
      for (const k of ['enter', 'space']) if (!handled.has(k)) handled.set(k, { group: 'tile button', action: main[1] });
    }
    const named = ['arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'home', 'end', 'enter', 'space', 'delete', 'backspace', 'r', 's', 'z'];
    const lost = named.filter((k) => !handled.has(k));
    expect(lost, `keys a focused tile should handle that this scan no longer finds: ${lost.join(', ')}`).toEqual([]);

    const entries = new Map(DOCUMENTED_SHORTCUTS.filter((d) => d.area === 'Multi-view').map((d) => [normalizeCombo(d.combo), d.descKey]));
    const missing = [...handled.keys()].filter((k) => !entries.has(k));
    expect(missing, `wall keys with no Multi-view entry in DOCUMENTED_SHORTCUTS: ${missing.join(', ')}`).toEqual([]);

    // Keys that run the same code share one line of help, and one line of help never covers keys
    // that do different things. Separate cases that call the same handler may share it.
    const en = JSON.parse(read('src/i18n/en/multiview.json')) as Record<string, string>;
    const says: Record<string, RegExp> = {
      neighbour: /\bmove focus\b/i,
      focus: /\bfocus\b/i,
      onClose: /\bclose\b/i,
      onReplace: /\breplace\b/i,
      onSwapStart: /\bmove\b/i,
      onSwapCancel: /\bcancel\b/i,
      onEnlarge: /\blarge\b/i,
      onMainClick: /\bsound\b/i,
    };
    const descOfGroup = new Map<string, string>();
    // What each help line covers: the handler each key runs, or its case group when the scan
    // cannot tell which handler that is.
    const jobsOfDesc = new Map<string, Set<string>>();
    for (const [k, { group, action }] of handled) {
      const desc = entries.get(k)!;
      expect(desc, `${k}: help text lives in the multiview namespace`).toMatch(/^multiview:\w+$/);
      const shared = descOfGroup.get(group);
      expect(shared ?? desc, `${k} runs the same code as other ${group} keys but has its own help text`).toBe(desc);
      descOfGroup.set(group, desc);
      jobsOfDesc.set(desc, (jobsOfDesc.get(desc) ?? new Set<string>()).add(action ?? group));
      if (!action) continue;
      expect(says[action], `${k} calls ${action}: list the word its help text must contain`).toBeDefined();
      const text = en[desc.slice('multiview:'.length)] ?? '';
      expect(text, `${k} calls ${action}, so its help (${desc}) should say so`).toMatch(says[action]!);
    }
    const mixed = [...jobsOfDesc].filter(([, jobs]) => jobs.size > 1).map(([d, jobs]) => `${d} (${[...jobs].join(', ')})`);
    expect(mixed, `help text shared by keys that do different things: ${mixed.join('; ')}`).toEqual([]);

    // And the other way: every Multi-view entry is a key the wall or the page really handles.
    const page = combosIn(read('src/features/multiview/components/MultiviewPage.tsx'));
    const stale = [...entries.keys()].filter((c) => !handled.has(c) && !page.includes(c));
    expect(stale, `Multi-view entries for keys neither the wall nor the page handles: ${stale.join(', ')}`).toEqual([]);
  });

  it('says list reordering keys work in the dialogs that bind them (wiring-r1 F3)', () => {
    // SortableList (the Alt+arrow handler) is only used by these two dialogs, not by the list page.
    const users = ['ManageListsDialog.tsx', 'EditItemsDialog.tsx'];
    for (const f of users) expect(read(`src/features/lists/dialogs/${f}`), f).toContain('<SortableList');
    expect(read('src/features/lists/pages/ListPage.tsx')).not.toContain('<SortableList');
    const shell = JSON.parse(read('src/i18n/en/shell.json')) as Record<string, string>;
    const lists = JSON.parse(read('src/i18n/en/lists.json')) as Record<string, string>;
    const rows = DOCUMENTED_SHORTCUTS.filter((d) => d.area === 'Lists' && d.combo.startsWith('alt+'));
    expect(rows.map((d) => d.combo)).toEqual(['alt+arrowup', 'alt+arrowdown']);
    for (const d of rows) {
      expect(shell[d.descKey], d.descKey).toContain(lists.manageLists);
      expect(shell[d.descKey], d.descKey).toContain(lists.editChannels);
    }
  });

  it('says "item", not "channel", for the row menu on pages that list movies too (library3 follow-up)', () => {
    const shell = JSON.parse(read('src/i18n/en/shell.json')) as Record<string, string>;
    for (const area of ['Favorites', 'Recently watched']) {
      const rows = DOCUMENTED_SHORTCUTS.filter((d) => d.area === area && (d.combo === 'shift+f10' || d.combo === 'contextmenu'));
      expect(rows, area).toHaveLength(2);
      for (const d of rows) expect(shell[d.descKey], area).toBe('Open the menu for the focused item');
    }
  });

  it('every documented description key exists in English', () => {
    for (const d of DOCUMENTED_SHORTCUTS) {
      const [ns, key] = d.descKey.includes(':') ? d.descKey.split(':') : ['shell', d.descKey];
      const en = JSON.parse(read(`src/i18n/en/${ns}.json`)) as Record<string, string>;
      expect(en[key!], d.descKey).toBeTruthy();
    }
  });

  it('documents every useShortcut combo registered by a feature page', () => {
    for (const file of [
      'src/features/sources/SourcesPage.tsx',
      'src/features/library/pages/DownloadsPage.tsx',
      'src/features/library/pages/FavoritesPage.tsx',
      'src/features/library/pages/MyVideoDetailPage.tsx',
      'src/features/live/components/LivePage.tsx',
    ]) {
      const bound = combosIn(read(file));
      expect(bound.length, file).toBeGreaterThan(0);
      for (const c of bound) expect(documented, `${file}: ${c}`).toContain(c);
    }
    for (const c of ['shift+arrowleft', 'shift+arrowright']) expect(documented, c).toContain(c);
  });

  it('every area has a namespaced label key that exists in English', () => {
    for (const d of DOCUMENTED_SHORTCUTS) {
      const key = SHORTCUT_AREA_KEYS[d.area];
      expect(key, d.area).toMatch(/^\w+:\w+$/);
      const [ns, k] = key!.split(':');
      const en = JSON.parse(read(`src/i18n/en/${ns}.json`)) as Record<string, string>;
      expect(en[k!], key).toBeTruthy();
    }
  });

  it('shows every documented area under its translated label, never the raw id', () => {
    // An area missing from SHORTCUT_AREA_KEYS would come back as its English id, without the marker.
    const groups = shortcutReference([], (k) => `<${k}>`);
    expect(groups.length).toBeGreaterThan(0);
    for (const [area] of groups) expect(area, area).toMatch(/^</);
  });

  it('states the seek bar large step (30 s) in every locale', () => {
    const dir = join(ROOT, 'src', 'i18n');
    for (const l of readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory())) {
      const json = JSON.parse(readFileSync(join(dir, l.name, 'shell.json'), 'utf8')) as Record<string, string>;
      for (const key of ['scSeekBackLarge', 'scSeekForwardLarge']) expect(json[key], `${l.name}.${key}`).toContain('30');
    }
  });

  it('shows the digits of the tiles Multi-view can have, not all ten', () => {
    const sound = DOCUMENTED_SHORTCUTS.filter((d) => d.descKey === 'multiview:shortcutSound');
    expect(sound.map((d) => d.combo)).toEqual([`1-${MAX_TILES}`]);
  });

  it('documents Escape for going back in movie and series views', () => {
    expect(DOCUMENTED_SHORTCUTS.some((d) => d.combo === 'escape' && d.area === 'Vod' && d.descKey === 'scVodBack')).toBe(true);
  });

  it('documents Escape for leaving picture-in-picture', () => {
    expect(DOCUMENTED_SHORTCUTS.some((d) => d.combo === 'escape' && d.area === 'Playback' && d.descKey === 'player:exitPip')).toBe(true);
  });

  it('states the real seek step in every locale', () => {
    const dir = join(ROOT, 'src', 'i18n');
    const locales = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory());
    expect(locales.length).toBe(19);
    for (const l of locales) {
      const json = JSON.parse(readFileSync(join(dir, l.name, 'shell.json'), 'utf8')) as Record<string, string>;
      for (const key of ['scSeekBack', 'scSeekForward']) {
        expect(json[key], `${l.name}.${key}`).toContain(String(SEEK_STEP));
        expect(json[key], `${l.name}.${key}`).not.toMatch(/(^|\D)5(\D|$)/);
      }
    }
  });

  it('merges a feature area registered under its translated name with the documented area', () => {
    const label = (a: string) => (a === 'Live' ? 'Live TV' : a);
    const groups = groupShortcuts(
      [{ combo: 'mod+b', description: 'Toggle sidebar (live)', area: 'Live TV' }],
      [
        { combo: 'mod+b', description: 'Sidebar (doc)', area: 'Live' },
        { combo: 'digit', description: 'Digits (doc)', area: 'Live' },
        { combo: 'mod+k', description: 'Palette', area: 'Global' },
      ],
      label,
    );
    expect(groups.map(([a]) => a)).toEqual(['Global', 'Live TV']);
    const live = groups.find(([a]) => a === 'Live TV')![1];
    expect(live.map((s) => s.description)).toEqual(['Toggle sidebar (live)', 'Digits (doc)']);
  });

  it('the filter matches printed key names, not only the combo syntax', () => {
    expect(shortcutHaystack({ combo: 'mod+k', description: 'Palette', area: 'Global' })).toContain('ctrl');
    expect(shortcutHaystack({ combo: 'pageup', description: 'Previous channel', area: 'Playback' })).toContain('pgup');
  });
});
