/**
 * Finding a setting by its words. While something is typed in "Search settings", the page shows the
 * rows that match from every section, one under the other, each with its own control. A row knows by
 * itself whether it matches (useFound), so a setting is found because it is on the page, and no list
 * of settings has to be kept beside it.
 */

import { createContext, isValidElement, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { containsWords, SETTING_TARGETS } from '@/shell/settingTargets';

interface Find {
  text: string;
  /** More words for a setting, by its name in the app's language: the ones the palette finds it by. */
  keywords: ReadonlyMap<string, string>;
  /** Counts a row that matches, until it goes. */
  hit: () => () => void;
}

const FindContext = /* @__PURE__ */ createContext<Find | null>(null);

/** Where a row is: the names of its section and group find every row in them. */
const PlaceContext = /* @__PURE__ */ createContext({ section: '', group: '' });

/** True inside search results, where only rows show: no headings, notes, lists or previews. */
export function useFinding(): boolean {
  return useContext(FindContext) !== null;
}

export function Place({ section, group, children }: { section?: string; group?: string; children: ReactNode }) {
  const above = useContext(PlaceContext);
  const value = useMemo(() => ({ section: section ?? above.section, group: group ?? (section === undefined ? above.group : '') }), [section, group, above]);
  return <PlaceContext.Provider value={value}>{children}</PlaceContext.Provider>;
}

/** The words of a row's name or help, whatever they are wrapped in. */
function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return '';
}

/**
 * Whether a row shows. Outside search it always does; in search when every word typed is in its name,
 * its help, its keywords or the names above it, and then `section` says where it is from.
 */
export function useFound(name: ReactNode, help?: ReactNode): { shown: boolean; section?: string } {
  const find = useContext(FindContext);
  const place = useContext(PlaceContext);
  const label = textOf(name);
  const shown = !find || containsWords([label, textOf(help), find.keywords.get(label), place.group, place.section].join(' '), find.text);
  // Before paint, so "nothing found" never flashes.
  useLayoutEffect(() => (find && shown ? find.hit() : undefined), [find, shown]);
  return { shown, section: find ? place.section : undefined };
}

/** The rows under it that match `text`, and `summary` told how many there are. */
export function FindResults({ text, summary, children }: { text: string; summary: (count: number) => ReactNode; children: ReactNode }) {
  const { i18n } = useTranslation();
  const [count, setCount] = useState(0);
  const keywords = useMemo(() => new Map(SETTING_TARGETS.map((s) => [i18n.t(s.label), s.keywords.join(' ')])), [i18n, i18n.language]);
  const find = useMemo<Find>(
    () => ({
      text,
      keywords,
      hit: () => {
        setCount((n) => n + 1);
        return () => setCount((n) => n - 1);
      },
    }),
    [text, keywords],
  );
  return (
    <>
      <div className="flex flex-col divide-y divide-divider">
        <FindContext.Provider value={find}>{children}</FindContext.Provider>
      </div>
      {summary(count)}
    </>
  );
}
