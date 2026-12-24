import { epgOffsetMinutesOf } from '@/api/bootPrefetch';
import type { Settings } from '@/api/types';
import { useSettingsValue } from '@/shell/useSettings';

/** Rendering preferences the live views apply to channel names and programme times. */
export interface DisplayPrefs {
  stripCountryPrefix: boolean;
  epgOffsetMinutes: number;
}

/** `stripCountryPrefix` / `epgOffsetMinutes` are B2-fix1's `Settings` fields; read them defensively until they land. */
export function displayPrefsOf(settings: Settings | undefined): DisplayPrefs {
  const s = settings as (Settings & Partial<DisplayPrefs>) | undefined;
  return {
    stripCountryPrefix: s?.stripCountryPrefix === true,
    // The boot prefetch reads the offset the same way, for the now/next it asks ahead.
    epgOffsetMinutes: epgOffsetMinutesOf(settings),
  };
}

/** Until the settings have loaded. */
const UNREAD: DisplayPrefs = { stripCountryPrefix: false, epgOffsetMinutes: 0 };

/**
 * The same object until one of the two changes. Every tile and row of channels reads it, and the write
 * of another setting (the last screen, saved after each move) renders none of them again.
 */
export function useDisplayPrefs(): DisplayPrefs {
  return useSettingsValue(displayPrefsOf).data ?? UNREAD;
}
