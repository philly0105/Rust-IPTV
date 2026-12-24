// Icons Home already shares with the shell: a lucide glyph that the player also uses (Trash2) was
// grouped into a chunk with player code, which put the player store in Home's first render.
import { CircleCheck, Info, X } from 'lucide-react';
import { useContext, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { NavigateFunction } from 'react-router';

import { useRpcQuery } from '@/api/query';
import { itemKey, type ItemRef, type PlaybackPosition } from '@/api/types';
import { timeLeftText } from '@/lib/timeLeft';
import { snapshotTitle } from '@/lib/title';

import { ContinueCard, LocksContext, itemPath, type CardMenuItem } from './cards';
import type { RailCardProps } from './DashboardRail';
import { useNearView } from './nearView';
import type { PlayFn } from './play';
import { minutesLeft, watchedFraction } from './progress';
import { useStableNavigate } from './stableNavigate';
import { useInCatalog } from './useInCatalog';

/**
 * The card menu's actions load on the click: their watched-state module shares a chunk with the
 * player store, and a static import put that store in Home's first render.
 */
const continueActions = () => import('./continueActions');

/** The title of what was left half-watched, as its page has it: a snapshot of an older version still carries the provider's tags and year */
export const halfTitle = (p: PlaybackPosition, t: TFunction): string => (p.snapshot?.title && snapshotTitle(p.ref, p.snapshot.title).title) || t('untitled');

/**
 * The menu of a title to resume: Go to details, Mark watched (the episode
 * it resumes), Remove from continue watching, the last two with an Undo. Shared by the card in
 * the row and the picture at the top, so the two never offer different things.
 */
export function continueMenu(p: PlaybackPosition, title: string, navigate: NavigateFunction, t: TFunction): CardMenuItem[] {
  return [
    { id: 'details', label: t('goToDetails'), icon: <Info className="size-4" />, onSelect: () => navigate(itemPath(p.ref)) },
    { id: 'watched', label: t('vod:markWatched'), icon: <CircleCheck className="size-4" />, onSelect: () => void continueActions().then((m) => m.markContinueWatched(p, title, t)) },
    { id: 'remove', label: t('removeFromContinue'), icon: <X className="size-4" />, onSelect: () => void continueActions().then((m) => m.removeFromContinue(p, title, t)) },
  ];
}

/**
 * The detail page's backdrop of a resumed movie or series (a local catalog read, shared with the
 * top picture's query), read once the card is near the view: until then, and while it loads, the card
 * draws its poster, so a long row does not ask for every one of its titles at once.
 */
function useBackdrop(ref: ItemRef, near: boolean): string | undefined {
  const vod = ref.contentType === 'movie' || ref.contentType === 'series';
  const kept = useInCatalog(ref);
  const item = useRpcQuery('catalog.item', { ref }, { enabled: vod && near && kept, staleTime: 10 * 60_000 });
  const d = item.data as { backdropUrl?: string } | undefined;
  return d && 'backdropUrl' in d ? d.backdropUrl : undefined;
}

/** Something half-watched: its picture, the episode, the time left, and its menu. A press goes on with it. */
export function HalfCard({ position: p, rail, locked, play }: { position: PlaybackPosition; rail: RailCardProps; /** It asks for the PIN; by default what the page knows (LocksContext). */ locked?: boolean | undefined; play: PlayFn }) {
  const { t, i18n } = useTranslation('shell');
  const navigate = useStableNavigate();
  const [card, setCard] = useState<HTMLElement | null>(null);
  const known = useContext(LocksContext)(itemKey(p.ref));
  const backdropUrl = useBackdrop(p.ref, useNearView(card));
  const title = halfTitle(p, t);
  const left = minutesLeft(p);
  const series = p.ref.contentType === 'series';
  const snapshot = p.snapshot;
  return (
    <ContinueCard
      rail={{ ...rail, ref: setCard }}
      title={title}
      episode={series ? snapshot?.subtitle : undefined}
      left={left !== undefined ? timeLeftText(left, t, i18n.language) : !series ? snapshot?.subtitle : undefined}
      progress={watchedFraction(p)}
      posterUrl={snapshot?.posterUrl}
      backdropUrl={backdropUrl}
      sourceId={p.ref.sourceId}
      locked={locked ?? known}
      ariaLabel={t('resumeTitle', { title })}
      menu={continueMenu(p, title, navigate, t)}
      onPlay={() => play({ ref: p.ref, episodeId: p.episodeId, title, subtitle: snapshot?.subtitle, posterUrl: snapshot?.posterUrl })}
    />
  );
}
