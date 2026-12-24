/** Finding a source's groups by what is typed and by their region, for lists of thousands of them. */

import { groupRegion } from './groupRegion';

/** Case- and accent-insensitive form for the group filter: "espana" finds "España", "ÉCOLE" finds "ecole". */
export function foldForFilter(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
}

/** Ends each folded name in {@link FoldedNames.text}; a typed filter holding it is compared name by name. */
const NAME_END = '\u0000';

interface FoldedNames {
  /** Every name folded by {@link foldForFilter}, each followed by NAME_END. */
  text: string;
  /** Where each name starts in `text`, and `text.length` last. */
  starts: Int32Array;
  /** The last filter searched for and the names holding it: a filter typed on from it searches only those. */
  last?: { q: string; hits: number[] };
}

/** Per list: its names folded for the filter, and their regions, each worked out on first use. */
const nameIndexes = new WeakMap<readonly object[], { folded?: FoldedNames; regions?: (string | null)[] }>();

function foldNames<T>(list: readonly T[], nameOf: (item: T) => string): FoldedNames {
  const starts = new Int32Array(list.length + 1);
  let text = '';
  for (let i = 0; i < list.length; i++) {
    starts[i] = text.length;
    text += foldForFilter(nameOf(list[i]!)) + NAME_END;
  }
  starts[list.length] = text.length;
  return { text, starts };
}

/**
 * Indices of the names holding `q`, in order: one search through all the names, which skips to
 * the next name after a hit, or through the last filter's hits only when `q` holds that filter.
 */
function namesHolding(names: FoldedNames, q: string): number[] {
  const { text, starts, last } = names;
  if (last?.q === q) return last.hits;
  const out: number[] = [];
  const count = starts.length - 1;
  if (q.includes(NAME_END)) {
    for (let i = 0; i < count; i++) if (text.slice(starts[i]!, starts[i + 1]! - 1).includes(q)) out.push(i);
  } else {
    // The names to search, in order: every name, or the last filter's hits when `q` holds it.
    const from = last && q.includes(last.q) ? last.hits : undefined;
    const total = from ? from.length : count;
    const nameAt = (k: number) => (from ? from[k]! : k);
    // Each search finds the next hit at or after the next name to search; the names it passed hold none.
    for (let k = 0; k < total; k++) {
      const at = text.indexOf(q, starts[nameAt(k)]!);
      if (at < 0) break;
      while (k + 1 < total && starts[nameAt(k + 1)]! <= at) k++;
      const i = nameAt(k);
      if (at < starts[i + 1]!) out.push(i);
    }
  }
  names.last = { q, hits: out };
  return out;
}

/**
 * The items of `list` whose name holds `q` (already folded by {@link foldForFilter}) and, with
 * `region`, whose name carries that region's tag ({@link groupRegion}) or that `keep` names, in
 * order. A list's names are folded and their regions read once, and a keystroke then searches them
 * as one text: folding 20,000 group names on each keystroke took 7 ms. Read a list with one `nameOf` only.
 */
export function filterByName<T extends object>(list: readonly T[], nameOf: (item: T) => string, q: string, region: string | null, keep?: (item: T) => boolean): T[] {
  if (!q && !region) return list.slice();
  let index = nameIndexes.get(list);
  if (!index) {
    index = {};
    nameIndexes.set(list, index);
  }
  const regions = region ? (index.regions ??= list.map((item) => groupRegion(nameOf(item)))) : undefined;
  const inRegion = (i: number) => !regions || regions[i] === region || !!keep?.(list[i]!);
  const out: T[] = [];
  if (q) {
    for (const i of namesHolding((index.folded ??= foldNames(list, nameOf)), q)) if (inRegion(i)) out.push(list[i]!);
  } else {
    for (let i = 0; i < list.length; i++) if (inRegion(i)) out.push(list[i]!);
  }
  return out;
}
