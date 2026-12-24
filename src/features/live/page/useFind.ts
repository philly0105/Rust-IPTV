import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';

/**
 * Typing pauses this long before the channels are looked through. `catalog.channels` answers a list
 * of 20,000 in 5-17 ms, so the wait is almost all of the time to results: short, and what was found
 * before stays up meanwhile, so typing never flashes a skeleton.
 */
export const SEARCH_DEBOUNCE_MS = 90;

export interface Find {
  /** What is in the field. */
  typed: string;
  /** What is looked for: the same, once typing rests. */
  words: string;
  field: RefObject<HTMLInputElement | null>;
  type(value: string): void;
  /** Looks for these words at once, as when they come from somewhere else. */
  put(words: string): void;
  clear(): void;
  /** Looks for what is typed at once. True when that is still to be looked for. */
  commit(): boolean;
}

/** The words of Live's search field. `scope` names the page: another source starts with an empty field, or with the words that came along. */
export function useFind(scope: string, carried: string | undefined): Find {
  const [typed, setTyped] = useState(carried ?? '');
  const [words, setWords] = useState((carried ?? '').trim());
  const field = useRef<HTMLInputElement>(null);

  const latest = useRef({ scope, carried, typed, words });
  const put = useCallback((value: string) => {
    setTyped(value);
    setWords(value.trim());
  }, []);
  // Another page, or the same one opened with words to look for.
  useEffect(() => {
    if (latest.current.scope === scope && latest.current.carried === carried) return;
    put(carried ?? '');
  }, [scope, carried, put]);
  useEffect(() => {
    latest.current = { scope, carried, typed, words };
  });

  useEffect(() => {
    const value = typed.trim();
    if (value === words) return;
    const timer = setTimeout(() => setWords(value), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [typed, words]);

  const clear = useCallback(() => put(''), [put]);
  // Clearing is done at once: there is nothing to wait for.
  const type = useCallback((value: string) => (value === '' ? put('') : setTyped(value)), [put]);
  const commit = useCallback(() => {
    const value = latest.current.typed.trim();
    if (value === latest.current.words) return false;
    setWords(value);
    return true;
  }, []);
  return useMemo(() => ({ typed, words, field, type, put, clear, commit }), [typed, words, type, put, clear, commit]);
}
