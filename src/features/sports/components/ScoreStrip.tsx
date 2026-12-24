/**
 * The day's games in one slim line over the foot of the picture: a press puts a game there, and starts
 * nothing. The one that plays comes first, in its teams' colours.
 */

import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { listSeparator } from '@/lib/intl';

import { ChipRow, cn, motionOff } from '../deps';
import { matchTones } from '../lib/colors';
import { clockLabel, finalLabel, inOrder, spokenGame, startLabel } from '../lib/say';
import type { Game } from '../lib/types';
import { TeamMark } from './MatchArt';

export interface StripGame {
  game: Game;
  /** The channel it is on, as the page writes it. */
  channel?: string | undefined;
}

function Tile({ game, channel, on, playing, id, panel, onChoose }: StripGame & { on: boolean; playing: boolean; id: string; panel: string; onChoose(): void }) {
  const { t, i18n } = useTranslation('sports');
  const lang = i18n.language;
  const live = game.phase === 'live';
  const clock = live ? clockLabel(game, lang, t, true) : '';
  const status = live ? clock || t('common:live') : game.phase === 'final' ? finalLabel(game, t) : game.phase === 'scheduled' ? startLabel(game, lang, t) : t(game.phase);
  const under = playing ? t('playing') : channel;
  const tones = matchTones(game.away, game.home);
  return (
    <button
      type="button"
      role="tab"
      id={id}
      aria-selected={on}
      aria-controls={panel}
      aria-label={[spokenGame(game, lang, t), live ? t('common:live') : null, status, under].filter((p, i, all) => p && all.indexOf(p) === i).join(listSeparator(lang))}
      tabIndex={on ? 0 : -1}
      onClick={onChoose}
      data-testid="sports-tile"
      data-game={game.key}
      className={cn(
        'group/tile relative flex h-14 shrink-0 items-stretch gap-3 rounded-md pe-3.5 text-start pill-dark hover:pill-dark-hover',
        "after:pointer-events-none after:absolute after:-inset-px after:rounded-[inherit] after:content-[''] motion-safe:after:transition-shadow aria-selected:after:shadow-[0_0_0_0.1875rem_#fff]",
        'motion-safe:transition-[scale,background-color] motion-safe:active:scale-[0.97]',
      )}
    >
      <span className="grid max-w-38 min-w-27 grid-rows-2 overflow-hidden rounded-s-[inherit]">
        {inOrder(game, t).map((team) => {
          const tone = team === game.away ? tones.away : tones.home;
          return (
            <span
              key={team.id}
              className={cn(
                'flex min-w-0 items-center gap-2 ps-2.5 pe-2 text-body-sm leading-none font-semibold',
                playing ? 'text-white' : game.phase === 'final' && team.winner === false ? 'text-fg-muted' : 'text-fg',
              )}
              style={playing ? { background: tone } : undefined}
            >
              <TeamMark team={team} className="size-5 shrink-0" dot={tone} />
              <span className="min-w-0 flex-1 truncate">{team.abbreviation || team.shortDisplayName}</span>
              {team.score !== null ? <span className="tabular">{team.score}</span> : null}
            </span>
          );
        })}
      </span>
      <span className="grid min-w-0 content-center gap-1 text-caption leading-4">
        {/* A start is never cut; ESPN's own words for a delay can be long. */}
        <span className={cn('font-semibold tabular', live ? 'text-live' : 'text-fg', game.phase === 'scheduled' ? 'whitespace-nowrap' : 'max-w-33 truncate')}>{status}</span>
        {under ? (
          <span dir="auto" className="max-w-33 truncate text-match-parent text-fg-muted">
            {under}
          </span>
        ) : null}
      </span>
    </button>
  );
}

export function ScoreStrip({
  games,
  current,
  playing,
  panel,
  tabId,
  onChoose,
}: {
  games: readonly StripGame[];
  /** The key of the game in the picture. */
  current: string;
  /** The key of the one that plays. */
  playing: string | null;
  panel: string;
  tabId(key: string): string;
  onChoose(key: string): void;
}) {
  const { t } = useTranslation('sports');
  const row = useRef<HTMLDivElement>(null);
  // The chosen tile is in view, whether it was pressed here, on a card, or picked by the page.
  useLayoutEffect(() => {
    const list = row.current;
    const tile = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!list || !tile || list.scrollWidth - list.clientWidth <= 1) return;
    const box = list.getBoundingClientRect();
    const r = tile.getBoundingClientRect();
    const room = parseFloat(getComputedStyle(list).scrollPaddingInlineStart) || 0;
    const by = r.left < box.left + room ? r.left - box.left - room : r.right > box.right - room ? r.right - box.right + room : 0;
    if (by !== 0) list.scrollBy?.({ left: by, behavior: motionOff() ? 'auto' : 'smooth' });
  }, [current]);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const tabs = [...(row.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
    // From the tile with the focus: with the key held down, the picture is a step or two behind.
    const focused = tabs.findIndex((tab) => tab === document.activeElement);
    const at = focused >= 0 ? focused : games.findIndex((g) => g.game.key === current);
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    const step = e.key === 'ArrowRight' ? (rtl ? -1 : 1) : e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? games.length - 1 : step ? at + step : -1;
    const next = games[to];
    if (!next) return;
    e.preventDefault();
    onChoose(next.game.key);
    tabs[to]?.focus({ preventScroll: true });
  };
  return (
    <ChipRow ref={row} role="tablist" aria-label={t('strip')} onKeyDown={onKeyDown} gap="gap-2.5" data-testid="sports-strip">
      {games.map(({ game, channel }) => (
        <Tile
          key={game.key}
          game={game}
          channel={channel}
          on={game.key === current}
          playing={game.key === playing}
          id={tabId(game.key)}
          panel={panel}
          onChoose={() => onChoose(game.key)}
        />
      ))}
    </ChipRow>
  );
}
