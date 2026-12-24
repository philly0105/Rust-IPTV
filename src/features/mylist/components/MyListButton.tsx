/**
 * Adds a movie or series to My List, or takes it off (contract C3).
 *
 * A toggle button in each of its shapes: the accessible name stays the same and
 * `aria-pressed` carries the state, while the bookmark glyph fills in with the
 * accent once the title is saved. The work (optimistic patch, toasts, Undo)
 * lives in `useMyListToggle`. Live and radio refs render nothing.
 *
 * The state comes from the shared list, so until that list has loaded the
 * button cannot know it: it shows a plain bookmark, busy and disabled, with no
 * `aria-pressed` (a toggle from an unknown state would take a saved title off
 * the list). When the list could not be read it offers to read it again
 * instead of toggling.
 *
 * It sits beside a link to the title, not inside it: a button inside a link or
 * a listbox option is a nested interactive control.
 */

import { Bookmark, BookmarkCheck, BookmarkPlus, RefreshCw } from 'lucide-react';
import { useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { itemKey, type ItemRef, type ItemSnapshot } from '@/api/types';

import { Button, IconButton, Tooltip, cn } from '../deps';
import { useMyListState } from '../hooks/useMyList';
import { useMyListToggle } from '../hooks/useMyListToggle';
import { canSave } from '../lib/list';

export interface MyListButtonProps {
  itemRef: ItemRef;
  snapshot: ItemSnapshot;
  /**
   * `button`: labelled. `round`: an icon button (VL-hero-actions), with the state as its tooltip.
   * `hero`: a page's top, labelled "My List" from sm and a square on a phone, where the caption
   * under it names it.
   */
  variant?: 'button' | 'round' | 'hero';
  /** Its height, as the actions beside it. Default `lg`. */
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export function MyListButton({ itemRef, snapshot, variant = 'button', size = 'lg', className }: MyListButtonProps) {
  const { t } = useTranslation('mylist');
  const { keys, status, retry } = useMyListState();
  const toggle = useMyListToggle();
  const [pending, setPending] = useState(false);
  if (!canSave(itemRef)) return null;

  const ready = status === 'ready';
  const loading = status === 'loading';
  const inList = ready && keys.has(itemKey(itemRef));
  const title = snapshot.title;

  const onClick = (e: MouseEvent<HTMLButtonElement>) => {
    // It may stand on a card that takes clicks itself: this one is ours alone.
    e.preventDefault();
    e.stopPropagation();
    if (pending || loading) return;
    setPending(true);
    const work = ready ? toggle(itemRef, snapshot) : retry();
    void work.finally(() => setPending(false));
  };

  const hint = loading ? t('checkingHint') : !ready ? t('retryHint') : inList ? t('removeHint') : t('addHint');
  const Icon = loading ? Bookmark : !ready ? RefreshCw : inList ? BookmarkCheck : BookmarkPlus;
  // Pressed or not only once the state is known.
  const pressed = ready ? inList : undefined;
  const busy = pending || loading || undefined;

  if (variant === 'round') {
    return (
      <IconButton
        size={size}
        variant="secondary"
        label={t('toggleLabel', { title })}
        tooltip={hint}
        icon={<Icon aria-hidden size={size === 'sm' ? 16 : 18} className={cn(loading && 'motion-safe:animate-pulse')} />}
        aria-pressed={pressed}
        aria-busy={busy}
        aria-disabled={loading || undefined}
        onClick={onClick}
        data-testid="mylist-button"
        data-variant="round"
        data-state={status}
        data-in-list={inList || undefined}
        className={cn((pending || loading) && 'cursor-progress', className)}
      />
    );
  }

  if (variant === 'hero') {
    // From sm the button says "My List" beside the bookmark, so it is not one of two look-alike
    // save glyphs next to Favorite's heart (library-02); on a phone it is a square like the tiles
    // around it, whose caption names it. The name keeps the title and the tooltip says what a press does.
    return (
      <Tooltip content={hint}>
        <Button
          size={size}
          variant="secondary"
          aria-label={t('toggleLabel', { title })}
          icon={<Icon aria-hidden size={size === 'sm' ? 16 : 18} className={cn(loading && 'motion-safe:animate-pulse')} />}
          aria-pressed={pressed}
          aria-busy={busy}
          aria-disabled={loading || undefined}
          onClick={onClick}
          data-testid="mylist-button"
          data-variant="hero"
          data-state={status}
          data-in-list={inList || undefined}
          className={cn(
            size === 'lg' ? 'max-sm:w-12' : size === 'md' ? 'max-sm:w-10' : 'max-sm:w-8',
            'max-sm:px-0',
            (pending || loading) && 'cursor-progress',
            className,
          )}
        >
          <span className="max-sm:hidden">{t('buttonLabel')}</span>
        </Button>
      </Tooltip>
    );
  }

  return (
    <Tooltip content={hint}>
      <Button
        size={size}
        variant="secondary"
        icon={<Icon aria-hidden size={size === 'sm' ? 16 : 18} />}
        // Spinner in place of the glyph, aria-disabled and aria-busy while the list loads.
        loading={loading}
        aria-pressed={pressed}
        aria-busy={busy}
        onClick={onClick}
        data-testid="mylist-button"
        data-variant="button"
        data-state={status}
        data-in-list={inList || undefined}
        className={cn((pending || loading) && 'cursor-progress', className)}
      >
        {t('buttonLabel')}
      </Button>
    </Tooltip>
  );
}
