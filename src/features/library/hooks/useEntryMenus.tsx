import { lazy, Suspense, useCallback, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { Source } from '@/api/types';
import { ContextMenu, type MenuEntry } from '@/features/live/components/ContextMenu';

import type { EntryMenuRequest } from '../lib/entryMenu';

const EntryChannelMenu = lazy(() => import('../components/EntryChannelMenu').then((m) => ({ default: m.EntryChannelMenu })));

/** The menu of a saved movie or show, where it was asked for. */
export interface TitleMenuRequest {
  pos: { x: number; y: number };
  title: string;
  /** What it is ("Movie"), under the name on a phone's sheet. */
  about: string;
  items: readonly MenuEntry[];
}

/** A page's menus of saved entries: a channel has Live's own menu, a movie or a show the page's. `menus` goes at the end of the page. */
export function useEntryMenus(sources: ReadonlyMap<string, Source>): { openChannelMenu: (request: EntryMenuRequest) => void; openTitleMenu: (request: TitleMenuRequest) => void; menus: ReactNode } {
  const { t } = useTranslation('library');
  const [channel, setChannel] = useState<EntryMenuRequest | null>(null);
  const [title, setTitle] = useState<TitleMenuRequest | null>(null);
  // Live's menu, with the lists, Multi-view and the edits it leads to, loads with the first one.
  const [used, setUsed] = useState(false);
  if (channel && !used) setUsed(true);
  const closeChannel = useCallback(() => setChannel(null), []);
  const closeTitle = useCallback(() => setTitle(null), []);
  return {
    openChannelMenu: setChannel,
    openTitleMenu: setTitle,
    menus: (
      <>
        {used && (
          <Suspense fallback={null}>
            <EntryChannelMenu request={channel} sources={sources} onClose={closeChannel} />
          </Suspense>
        )}
        <ContextMenu pos={title?.pos ?? null} items={title?.items ?? []} label={title ? t('entryMenu', { title: title.title }) : ''} {...(title ? { header: { title: title.title, subtitle: title.about } } : {})} onClose={closeTitle} />
      </>
    ),
  };
}
