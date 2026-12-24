import { Copy, Info } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useRpcQuery } from '@/api/query';
import { sameRef, type Channel, type EpgProgram, type Source } from '@/api/types';
import { copyText } from '@/lib/clipboard';
import { joinList } from '@/shell/dashboard/cards';
import { Button, Dialog, errorDescription, fieldClass, useToast } from '@/ui';

import { ContextMenu, type MenuEntry } from '../components/ContextMenu';
import { channelMenuHeader, useChannelMenuItems } from '../hooks/useChannelMenuItems';
import { useDisplayPrefs } from '../hooks/useDisplayPrefs';
import { displayChannelName, plainChannelName } from '../lib/channelName';
import { formatDay, formatRange, ms } from '../lib/epgTime';

export interface GuideMenuRequest {
  pos: { x: number; y: number };
  channel: Channel;
  programme?: EpgProgram | undefined;
}

/**
 * A channel's menu (right click on its row, the context-menu key / Shift+F10 in the grid, a long
 * press, or "…" at the top): Live's own menu (LG-13), headed by the channel and what is on (LG-16).
 * Mounted only while open, so the guide asks for favorite, list, edit and lock state on demand. F2
 * and Shift+Delete belong to the Live list; the guide does not bind them, so no key hints here.
 */
export function GuideRowMenu({
  menu,
  source,
  nowTitle,
  favoriteOverride,
  now,
  onProgrammeLink,
  onPlay,
  onDetails,
  onMapGuide,
  onToggleFavorite,
  onClose,
}: {
  menu: GuideMenuRequest;
  source: Source | undefined;
  /** What is on, for a menu opened on the channel. */
  nowTitle: string | undefined;
  /** The state a toggle still in flight set, before `favorites.contains` has the core's answer. */
  favoriteOverride?: boolean | undefined;
  now: number;
  onProgrammeLink(url: string, programme: EpgProgram): void;
  onPlay(channel: Channel): void;
  onDetails(channel: Channel, programme: EpgProgram): void;
  onMapGuide(channel: Channel): void;
  onToggleFavorite(channel: Channel, wasFavorite: boolean): void;
  onClose(): void;
}) {
  const { t, i18n } = useTranslation('shell');
  const { stripCountryPrefix } = useDisplayPrefs();
  const { channel: ch, programme } = menu;
  const name = displayChannelName(ch.name, stripCountryPrefix);
  const favorites = useRpcQuery('favorites.contains', { refs: [ch.ref] });
  const favorite = favoriteOverride ?? (favorites.data ? favorites.data.some((r) => sameRef(r, ch.ref)) : undefined);
  const items = useChannelMenuItems(ch, { source, favorite, onPlay, onToggleFavorite, onMapGuide, programme, now, onProgrammeLink });
  const entries = useMemo((): MenuEntry[] => {
    if (!programme) return items;
    // Last of what the menu says about watching, before it goes on to the channel.
    const at = items.findIndex((e) => 'type' in e);
    const details: MenuEntry = { id: 'details', label: t('details'), icon: <Info className="size-4" />, onSelect: () => onDetails(ch, programme) };
    return at < 0 ? [...items, details] : [...items.slice(0, at), details, ...items.slice(at)];
  }, [items, programme, ch, onDetails, t]);
  // Opened on a programme: the header names it, since its entries (catch-up, download, link) act on it.
  const subtitle = programme ? joinList([programme.title, formatRange(programme, i18n.language)], i18n.language) : nowTitle;
  return <ContextMenu pos={menu.pos} items={entries} header={channelMenuHeader(ch, name, subtitle)} label={plainChannelName(ch.name, stripCountryPrefix)} onClose={onClose} />;
}

export interface ProgrammeLink {
  url: string;
  programme: EpgProgram;
}

/** A programme's link the clipboard refused, to copy by hand (see useProgrammeActions). */
export function ProgrammeLinkDialog({ link, onClose }: { link: ProgrammeLink | null; onClose(): void }) {
  const { t, i18n } = useTranslation('live');
  const { toast } = useToast();
  const [shown, setShown] = useState(link);
  if (link && link !== shown) setShown(link);
  const lang = i18n.language;
  const copy = () => {
    // A press of its own: the clipboard takes it now that no request stands between.
    copyText(link?.url ?? '').then(
      () => {
        toast({ title: t('programmeLinkCopied'), variant: 'success' });
        onClose();
      },
      (err: unknown) => toast({ title: t('copyFailed'), description: errorDescription(err), variant: 'error' }),
    );
  };
  return (
    <Dialog
      open={!!link}
      onClose={onClose}
      title={t('copyProgrammeUrl')}
      description={shown ? joinList([shown.programme.title, `${formatDay(ms(shown.programme.start), lang)} ${formatRange(shown.programme, lang)}`], lang) : undefined}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('close')}
          </Button>
          <Button variant="primary" icon={<Copy aria-hidden size={16} />} onClick={copy}>
            {t('copyLink')}
          </Button>
        </>
      }
    >
      <p className="mb-2 text-body-sm text-fg-muted">{t('copyManually')}</p>
      <input
        type="text"
        readOnly
        value={shown?.url ?? ''}
        aria-label={t('copyProgrammeUrl')}
        data-autofocus
        data-testid="programme-link-field"
        onFocus={(e) => e.currentTarget.select()}
        className={fieldClass('md', 'w-full')}
      />
    </Dialog>
  );
}
