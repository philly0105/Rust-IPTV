/**
 * The page's two switches that reach past one filter: whether scores show, and whether today's games are on
 * Home too. Kept in localStorage like the page's other choices, in one store, so every card, the page and Home
 * follow a press at once. Light on purpose: Home reads it to know whether there is anything to load.
 */

import { useSyncExternalStore } from 'react';

const KEYS = {
  /** '1' while every score, and everything that hints at one, stays hidden. */
  hideScores: 'tsrust.sportsHideScores',
  /** '1' while Home has a row of today's games, which has the app ask ESPN there as well. */
  onHome: 'tsrust.sportsOnHome',
} as const;

type Pref = keyof typeof KEYS;

const values = new Map<Pref, boolean>();
const listeners = new Set<() => void>();

function read(pref: Pref): boolean {
  let on = values.get(pref);
  if (on === undefined) {
    try {
      on = localStorage.getItem(KEYS[pref]) === '1';
    } catch {
      on = false;
    }
    values.set(pref, on);
  }
  return on;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setPref(pref: Pref, on: boolean): void {
  values.set(pref, on);
  try {
    localStorage.setItem(KEYS[pref], on ? '1' : '0');
  } catch {
    // storage blocked: the choice holds until the app closes
  }
  for (const l of listeners) l();
}

/** Both are off until someone turns them on. */
export function usePref(pref: Pref): boolean {
  return useSyncExternalStore(subscribe, () => read(pref), () => false);
}

/** Tests: read localStorage again on the next use. */
export function forgetPrefsForTests(): void {
  values.clear();
}
