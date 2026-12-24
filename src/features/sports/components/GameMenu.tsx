/**
 * Everything that can be done about one game, in one menu for the whole page: watch it, start it over, its
 * other channels, a reminder, a recording, Multi-view, following either team, ESPN's page about it. A card
 * and the picture at the top ask for it.
 */

import { Bell, BellOff, Circle, ExternalLink, History, Info, Play, RotateCcw, Star, Tv } from 'lucide-react';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { ContextMenu, cn, ms, openExternalUrl, useMultiviewMenuItem, type MenuEntry } from '../deps';
import { setFollowed, teamKey, useFollowedTeams } from '../hooks/useFollowedTeams';
import { givenName, type StreamContext } from '../hooks/useStreamContext';
import { gameOffer } from '../lib/actions';
import type { StreamMatch } from '../lib/match';
import { inOrder, matchUp } from '../lib/say';
import type { Game } from '../lib/types';

export interface GameMenuRequest {
  game: Game;
  pos: { x: number; y: number };
}

/** A channel as Multi-view takes it, with the game under its name: a tile of "NFL 02" alone says nothing. */
export function wallInput(m: StreamMatch, ctx: Pick<StreamContext, 'strip'>, caption: string) {
  const { ref, logoUrl, number, categoryId } = m.channel;
  return {
    ref,
    title: givenName(m, ctx.strip),
    ...(logoUrl ? { logo: logoUrl } : {}),
    ...(number !== undefined ? { number } : {}),
    ...(categoryId ? { categoryId } : {}),
    caption,
  };
}

export function GameMenu({
  request,
  streams,
  ctx,
  current,
  onShow,
  onChannels,
  onClose,
}: {
  /** Null while no menu is open. */
  request: GameMenuRequest | null;
  streams: readonly StreamMatch[] | undefined;
  ctx: StreamContext;
  /** The game is in the picture at the top already. */
  current: boolean;
  onShow(game: Game): void;
  onChannels(game: Game): void;
  onClose(): void;
}) {
  const { t } = useTranslation('sports');
  const teams = useFollowedTeams();
  // The last one stays while the menu fades out.
  const last = useRef(request);
  if (request) last.current = request;
  const game = last.current?.game;
  const title = game ? matchUp(game, t) : '';
  const offer = game && gameOffer(game, streams, ctx, title);
  // Until the game is over: on the wall ahead of the start, and while it is on.
  const forWall = game && offer?.best && (game.phase === 'live' || game.phase === 'scheduled') ? wallInput(offer.best, ctx, title) : null;
  const wall = useMultiviewMenuItem(forWall);
  if (!game || !offer) return null;
  const { best, action, remind, record, channels } = offer;
  // Its archive plays: the player's line goes back to the start of it.
  const over = ctx.started === game.key && ctx.playing?.archive && !ctx.playing.failed ? null : offer.over;
  const reminder = best && remind ? ctx.reminderFor(best.channel.ref, remind) : undefined;
  const items: MenuEntry[] = [];
  if (best && action?.kind === 'watch') {
    items.push({ id: 'watch', label: t('live:watchLive'), icon: <Play aria-hidden size={16} className="fill-current" />, onSelect: () => void ctx.watch(game, best, title) });
  }
  if (best && action?.kind === 'replay') {
    items.push({ id: 'replay', label: t('replay'), icon: <History aria-hidden size={16} />, onSelect: () => void ctx.replay(game, best, action.program) });
  }
  if (over) items.push({ id: 'over', label: t('live:startOver'), icon: <RotateCcw aria-hidden size={16} />, onSelect: () => void ctx.replay(game, over.match, over.program) });
  if (channels.length > 0) items.push({ id: 'channels', label: t('gameChannels'), icon: <Tv aria-hidden size={16} />, onSelect: () => onChannels(game) });
  if (!current) items.push({ id: 'show', label: t('shell:details'), icon: <Info aria-hidden size={16} />, onSelect: () => onShow(game) });
  items.push({ id: 'later', type: 'separator' });
  if (best && remind && ctx.remindersOn && (reminder || ms(remind.start) > ctx.now)) {
    items.push({
      id: 'remind',
      label: t(reminder ? 'reminderRemove' : 'remindMe'),
      icon: reminder ? <BellOff aria-hidden size={16} /> : <Bell aria-hidden size={16} />,
      onSelect: () => void ctx.remind(best, remind, reminder),
    });
  }
  if (best && record) {
    const set = ctx.isRecording(best.channel.ref, record);
    items.push({ id: 'record', label: t(set ? 'recordingSet' : 'record'), icon: <Circle aria-hidden size={14} className="fill-live text-live" />, disabled: set, onSelect: () => void ctx.record(best, record) });
  }
  if (forWall) items.push(wall);
  items.push({ id: 'teams', type: 'separator' });
  for (const team of inOrder(game, t)) {
    const key = teamKey(game.league, team);
    const on = teams.has(key);
    items.push({
      id: `follow-${team.id}`,
      label: t(on ? 'unfollowTeam' : 'followTeam', { team: team.displayName }),
      icon: <Star aria-hidden size={16} className={cn(on && 'fill-current')} />,
      onSelect: () => setFollowed(key, !on, team),
    });
  }
  const { gamecastUrl } = game;
  if (gamecastUrl) {
    items.push({ id: 'espn', type: 'separator' });
    items.push({ id: 'gamecast', label: t('gamecast'), icon: <ExternalLink aria-hidden size={16} />, onSelect: () => openExternalUrl(gamecastUrl) });
  }
  const networks = [...new Set(game.broadcasts.map((b) => b.name))];
  return (
    <ContextMenu
      pos={request?.pos ?? null}
      label={t('gameMenu', { title })}
      header={{ title, ...(networks.length > 0 ? { subtitle: networks.join(' · ') } : {}) }}
      items={items}
      onClose={onClose}
    />
  );
}
