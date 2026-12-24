/** Focus stays visible: nothing in the live feature removes the outline without something in its place. */
import { cleanup, render, screen } from '@testing-library/react';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { ContextMenu } from '../components/ContextMenu';

afterEach(cleanup);

const FOLDERS = ['components', 'page'].map((name) => join(__dirname, '..', name));

/** What takes focus as a whole and draws nothing around itself, by a class only it has. */
const WHOLE: Record<string, string> = {
  // The channel menu's phone sheet, so that no item looks chosen. Its items show theirs, as in the kit Dialog's panel.
  'ContextMenu.tsx': 'inset-x-0 bottom-0',
  // The Groups panel, like a Dialog's.
  'ToolPanel.tsx': 'fixed z-50',
  // The list, for the moment until the channel under the cursor is read and takes the focus over.
  'ChannelGrid.tsx': 'focus-visible:ring-0',
};

describe('focus rings', () => {
  it('the menu item with the focus stands out as a whole, as the one under the pointer does', () => {
    render(
      <ContextMenu
        pos={{ x: 10, y: 10 }}
        label="Channel 1"
        items={[
          { id: 'play', label: 'Play', onSelect: () => undefined },
          { id: 'fav', label: 'Favorite', onSelect: () => undefined },
        ]}
        onClose={() => undefined}
      />,
    );
    for (const item of screen.getAllByRole('menuitem')) {
      expect(item.className.split(' ')).toEqual(expect.arrayContaining(['focus-visible:on-white', 'not-aria-disabled:hover:on-white']));
    }
    // the first item takes focus when the menu opens
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Play' }));
  });

  it('every outline-none comes with a ring (inputs get theirs from a focus-within label)', () => {
    const offenders: string[] = [];
    for (const [file, path] of FOLDERS.flatMap((dir) => readdirSync(dir).map((name) => [name, join(dir, name)] as const))) {
      if (!file.endsWith('.tsx')) continue;
      const src = readFileSync(path, 'utf8');
      src.split('\n').forEach((line, i) => {
        if (!line.includes('outline-none')) return;
        if (/(focus-visible|focus):ring-2/.test(line)) return;
        if (WHOLE[file] && line.includes(WHOLE[file])) return;
        // A bare input inside a <label className="... focus-within:ring-2 ...">: the label draws the ring.
        const above = src.split('\n').slice(0, i).join('\n');
        const label = above.lastIndexOf('<label');
        const inside = label >= 0 && !above.slice(label).includes('</label>');
        if (inside && /^<label[^>]*focus-within:ring-2/.test(above.slice(label))) return;
        offenders.push(`${file}:${i + 1}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});
