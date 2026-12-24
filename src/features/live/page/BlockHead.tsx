import { ChevronRight, Ellipsis, Lock } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { KEEP_SCROLL } from '@/shell/scrollMemory';
import { IconButton, SEE_ALL_LINK, cn } from '@/ui';

import { ChannelName } from '../components/ChannelLogo';
import { useLongPress } from '../hooks/useLongPress';
import { plainChannelName } from '../lib/channelName';
import { underButton } from './LiveCard';

export interface BlockHeadProps {
  id: string;
  title: string;
  /** The provider's own name for a group, whose tags are drawn quietly. */
  provided?: boolean;
  /** Beside the title: how many channels there are, where all of them are under it. */
  count?: string | undefined;
  /** "See all 115", where only the first ones are. */
  seeAll?: { to: string; label: string } | undefined;
  locked?: boolean;
  onMenu?: ((pos: { x: number; y: number }) => void) | undefined;
  /** At the far end, after the menu's button. */
  children?: ReactNode;
}

/**
 * The heading over a group's channels. The arrow keys pass it by, on their way from one group's
 * channels to the next one's: a shelf ends in a way to the rest, and the Groups panel has the menus.
 */
export function BlockHead({ id, title, provided = false, count, seeAll, locked = false, onMenu, children }: BlockHeadProps) {
  const { t } = useTranslation('live');
  const longPress = useLongPress((x, y) => onMenu?.({ x, y }));
  return (
    <div
      data-arrow-skip=""
      className={cn('group/head flex h-full items-center gap-2', onMenu && 'touch-manipulation [-webkit-touch-callout:none]')}
      onContextMenu={
        onMenu
          ? (e) => {
              e.preventDefault();
              onMenu({ x: e.clientX, y: e.clientY });
            }
          : undefined
      }
      {...(onMenu ? longPress : undefined)}
    >
      <h2 id={id} title={provided ? title : undefined} className="flex min-w-0 items-baseline gap-2.5 text-title text-fg">
        {provided ? <ChannelName name={title} className="truncate text-match-parent" /> : <span className="truncate">{title}</span>}
      </h2>
      {locked && <Lock size={14} role="img" aria-label={t('locked')} className="shrink-0 text-fg-subtle" data-testid="group-locked" />}
      {count && <span className="shrink-0 text-body-sm text-fg-subtle tabular">{count}</span>}
      {seeAll && (
        <Link to={seeAll.to} state={KEEP_SCROLL} className={cn(SEE_ALL_LINK, 'tabular')}>
          {seeAll.label}
          <ChevronRight aria-hidden size={14} className="rtl:rotate-180" />
        </Link>
      )}
      <span className="ms-auto flex shrink-0 items-center gap-1.5">
        {onMenu && (
          <IconButton
            size="sm"
            variant="ghost"
            label={t('shell:moreActionsFor', { title: provided ? plainChannelName(title, false) : title })}
            tooltip={t('common:moreActions')}
            icon={<Ellipsis aria-hidden size={18} />}
            aria-haspopup="menu"
            onClick={(e) => onMenu(underButton(e.currentTarget))}
            data-testid="group-menu-button"
            className="opacity-0 group-hover/head:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
          />
        )}
        {children}
      </span>
    </div>
  );
}
