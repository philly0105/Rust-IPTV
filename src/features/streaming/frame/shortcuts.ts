/**
 * The frame's keys: a digit opens the tab with that number (0 the tenth), and Escape leaves.
 * Escape on Home, Series, Movies and My List leaves the takeover for the page the user came from;
 * on Search and See all it goes back inside the service; title pages keep Escape for themselves
 * (stop playback, then back). A focused text field gives it up first: the first Escape leaves the
 * field, the next one leaves the page. One press is one step, however long it is held.
 */

import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';

import type { ServiceId } from '@/api/types';
import { useShortcut } from '@/shell';
import { isTextEntry } from '@/shell/ShellLayout';
import { modalOpen } from '@/shell/shortcuts';

import { servicePath, type ParsedStreamingPath } from '../nav';

const AREA = 'Streaming';

/** The tab a digit key names: 1 to 9 the first nine, 0 the tenth. */
export function digitTab(key: string): number | null {
  if (!/^[0-9]$/.test(key)) return null;
  return key === '0' ? 9 : Number(key) - 1;
}

export interface FrameShortcutsArgs {
  service: ServiceId;
  tabs: readonly ServiceId[];
  section: ParsedStreamingPath['section'];
  select(id: ServiceId): void;
  exit(): void;
}

export function useFrameShortcuts({ service, tabs, section, select, exit }: FrameShortcutsArgs): void {
  const { t } = useTranslation('shell');
  const navigate = useNavigate();
  const { key } = useLocation();
  // Pages opened inside this service since it opened: Back from Search or See all stays in
  // the service only when there is a page of it to go back to.
  const entry = useRef({ key, service });
  if (entry.current.service !== service) entry.current = { key, service };
  const inService = key !== entry.current.key;

  useShortcut(
    'digit',
    (e) => {
      const index = digitTab(e.key.length === 1 ? e.key : e.code.replace(/^(Digit|Numpad)/, ''));
      const id = index === null ? undefined : tabs[index];
      if (id && id !== service) select(id);
    },
    { description: t('scStreamingTab'), area: AREA },
  );

  useShortcut(
    'escape',
    (e) => {
      if (e.repeat) return;
      const active = document.activeElement;
      if (active instanceof HTMLElement && isTextEntry(active)) {
        active.blur();
        return;
      }
      if (section === 'search' || section === 'browse') {
        if (inService) navigate(-1);
        else navigate(servicePath(service));
        return;
      }
      exit();
    },
    {
      description: t('scStreamingExit'),
      area: AREA,
      allowInInput: true,
      priority: 1,
      enabled: section !== 'title',
      when: () => !modalOpen(),
    },
  );
}
