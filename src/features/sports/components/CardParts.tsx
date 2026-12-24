/** What a game's card says under and on its picture, the same on Game Day and in Home's row. */

import { Star } from 'lucide-react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';

import { Badge, cn } from '../deps';
import { clockLabel, finalLabel, inOrder, matchUpParts, startLabel } from '../lib/say';
import type { Game, GameTeam } from '../lib/types';

/** The caption lines under every wide card's picture. */
const NAMES = 'mt-3 block truncate text-match-parent text-base leading-5.5 font-semibold text-fg';
export const LINE = 'flex min-w-0 items-center gap-1.75 text-body-sm leading-5.5 text-fg-muted';

/** What stands between two teams without a score: when they start, else the word between their names. */
export function Middle({ game }: { game: Game }) {
  const { t, i18n } = useTranslation('sports');
  if (game.phase !== 'scheduled') return <span className="px-2 text-body font-medium text-white/80">{matchUpParts(t)[1]?.trim()}</span>;
  return (
    // Never cut: a day and a time that do not fit beside each other between the emblems stand on two lines.
    <span className="z-1 mx-1.5 inline-flex min-h-9 items-center rounded-control bg-black/45 px-3.5 py-1.5 text-center text-ui leading-5 font-semibold break-keep text-white tabular" data-testid="sports-start">
      {startLabel(game, i18n.language, t)}
    </span>
  );
}

/**
 * "Gales at Harbors", a poll rank before a ranked team and a star before a followed one. `tools`: the card has
 * its menu button beside the names, and on touch the stars in the corners of its picture for good.
 */
export function Names({ game, follows, tools = false }: { game: Game; follows(team: GameTeam): boolean; tools?: boolean }) {
  const { t } = useTranslation('sports');
  const [before, between, after] = matchUpParts(t);
  const [one, two] = inOrder(game, t);
  const name = (team: GameTeam) => (
    <>
      {follows(team) ? (
        <Star
          aria-hidden
          size={14}
          className={cn('me-1 inline-block -translate-y-px fill-current text-warning', tools && '[@media(hover:none)]:hidden')}
          data-testid="sports-team-followed"
        />
      ) : null}
      {team.rank !== null ? <span className="me-1 text-caption font-medium text-fg-subtle tabular">{team.rank}</span> : null}
      <bdi>{team.shortDisplayName}</bdi>
    </>
  );
  return (
    <span className={cn(NAMES, tools && 'pe-9')}>
      {before}
      {name(one)}
      <span className="font-normal text-fg-muted">{between}</span>
      {name(two)}
      {after}
    </span>
  );
}

/** How far the game is, in words, for a card's name. */
export function stateText(game: Game, playing: boolean, lang: string, t: TFunction<'sports'>): string {
  if (game.phase === 'live') return [playing ? t('playing') : t('shell:railOnNow'), clockLabel(game, lang, t)].filter(Boolean).join(', ');
  if (game.phase === 'final') return playing ? t('playing') : finalLabel(game, t);
  return game.phase === 'scheduled' ? startLabel(game, lang, t) : t(game.phase);
}

/** The same as a line. A game to come has its start in the picture, and none here. */
export function StateLine({ game, playing }: { game: Game; playing: boolean }) {
  const { t, i18n } = useTranslation('sports');
  if (game.phase === 'scheduled') return null;
  const clock = game.phase === 'live' ? clockLabel(game, i18n.language, t) : '';
  return (
    <span className={LINE} data-testid="sports-state">
      {game.phase === 'live' ? (
        <>
          <span aria-hidden className="size-2 shrink-0 rounded-full bg-live-dot" />
          <span className="min-w-0 truncate tabular">
            <span className="font-semibold text-fg">{playing ? t('playing') : t('shell:railOnNow')}</span>
            {clock ? <span data-testid="sports-clock">, {clock}</span> : null}
          </span>
        </>
      ) : game.phase === 'final' ? (
        <span className="min-w-0 truncate font-semibold text-fg tabular">{stateText(game, playing, i18n.language, t)}</span>
      ) : (
        <Badge variant="warning" data-testid="sports-phase-badge">
          {t(game.phase)}
        </Badge>
      )}
    </span>
  );
}
