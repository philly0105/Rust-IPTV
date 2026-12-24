/**
 * A match-up as a picture: the two teams' colours side by side with their emblems, on a card and across the
 * top of the page. The colours come from lib/colors.ts, where white reads on any of them.
 */

import { useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '../deps';
import { matchTones, type MatchTones } from '../lib/colors';
import { inOrder } from '../lib/say';
import type { Game, GameTeam } from '../lib/types';

/**
 * A team's emblem. While there is none, its short name in letters (their size in `letters`), or a disc of
 * its colour (`dot`) where the short name stands beside it anyway.
 */
export function TeamMark({
  team,
  className,
  letters,
  dot,
}: {
  team: Pick<GameTeam, 'logo' | 'abbreviation' | 'shortDisplayName'>;
  className: string;
  letters?: string;
  dot?: string;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  if (team.logo && team.logo !== broken) {
    return (
      <img
        src={team.logo}
        alt=""
        draggable={false}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setBroken(team.logo)}
        className={cn('object-contain', className)}
        data-testid="sports-logo"
      />
    );
  }
  if (dot !== undefined) {
    return (
      <span aria-hidden className={cn('grid place-items-center', className)}>
        <span className="size-3 rounded-full border border-white/40" style={{ background: dot }} />
      </span>
    );
  }
  return (
    <span aria-hidden className={cn('grid place-items-center leading-none font-bold tracking-[-0.03em] whitespace-nowrap text-white', className, letters)} data-testid="sports-letters">
      {team.abbreviation || team.shortDisplayName.slice(0, 3)}
    </span>
  );
}

/** The two colours as `--one` and `--two`, in the order the teams stand in. */
export function toneVars(tones: MatchTones, awayFirst: boolean): CSSProperties {
  return { '--one': awayFirst ? tones.away : tones.home, '--two': awayFirst ? tones.home : tones.away } as CSSProperties;
}

/** Leaning like a stroke of a pen; mirrored where the text runs the other way. */
const SPLIT = 'bg-[linear-gradient(106deg,var(--one)_49.85%,var(--two)_50.15%)] rtl:bg-[linear-gradient(254deg,var(--one)_49.85%,var(--two)_50.15%)]';

function Score({ team, lost, wide }: { team: GameTeam; lost: boolean; wide: boolean }) {
  return (
    <span className={cn('font-bold tracking-[-0.04em] text-white tabular', wide ? 'text-[1.875rem]' : 'text-[2.5rem]', 'leading-none', lost && 'opacity-72')} data-testid="sports-score">
      {team.score}
    </span>
  );
}

/**
 * The picture of a match-up on its card: emblem, score, score, emblem. Without a score, `middle` stands
 * between the two (when it starts, that it is on) and each side has its season so far.
 */
export function MatchArt({ game, middle }: { game: Game; middle: ReactNode }) {
  const { t } = useTranslation('sports');
  const { away, home } = game;
  const [one, two] = inOrder(game, t);
  const scored = away.score !== null && home.score !== null;
  const wide = Math.max(away.score ?? 0, home.score ?? 0) > 99;
  const lost = (team: GameTeam) => game.phase === 'final' && team.winner === false;
  // One size for both, by the longer of the two: "OMA" beside a score of two digits is as wide as its half allows.
  const longest = Math.max(away.abbreviation.length, home.abbreviation.length);
  const letters = longest > 3 ? 'text-[1.625rem]' : !scored ? 'text-[1.875rem]' : longest > 2 ? 'text-[2rem]' : 'text-[2.25rem]';
  const side = (team: GameTeam) => (
    // The season hangs under the emblem, so emblems, scores and what is between them share one line.
    <span className="relative grid min-w-0 place-items-center">
      <TeamMark team={team} className={scored || !team.record ? 'size-20' : 'size-17'} letters={letters} />
      {!scored && team.record ? (
        <span className="absolute top-full mt-1 text-caption leading-none font-medium whitespace-nowrap text-white/80 tabular" data-testid="sports-season">
          {team.record}
        </span>
      ) : null}
    </span>
  );
  return (
    <span
      aria-hidden
      className={cn('absolute inset-0 grid items-center justify-items-center px-3', scored ? 'grid-cols-[1.35fr_1fr_1fr_1.35fr]' : 'grid-cols-[1fr_auto_1fr]', SPLIT)}
      style={toneVars(matchTones(away, home), one === away)}
    >
      {side(one)}
      {scored ? (
        <>
          <Score team={one} lost={lost(one)} wide={wide} />
          <Score team={two} lost={lost(two)} wide={wide} />
        </>
      ) : (
        middle
      )}
      {side(two)}
    </span>
  );
}

/** The same small, at the start of a line about a game: two colours, two emblems. */
export function MatchTile({ game, className }: { game: Game; className?: string }) {
  const { t } = useTranslation('sports');
  const [one, two] = inOrder(game, t);
  return (
    <span
      aria-hidden
      className={cn('grid h-11 w-20 shrink-0 grid-cols-2 place-items-center rounded-md', SPLIT, className)}
      style={toneVars(matchTones(game.away, game.home), one === game.away)}
    >
      <TeamMark team={one} className="size-7" letters="text-[0.6875rem]" />
      <TeamMark team={two} className="size-7" letters="text-[0.6875rem]" />
    </span>
  );
}

/**
 * The same from edge to edge, at the top of the page: both colours and both emblems clear of the words at the
 * start, each on its half of the picture on a phone, where the words are below.
 */
export function MatchBackdrop({ game }: { game: Game }) {
  const { t } = useTranslation('sports');
  const [one, two] = inOrder(game, t);
  const mark = 'absolute size-[min(17vw,34vh)] -translate-y-1/2 top-[calc(var(--top-bar)+min(9.5vw,19vh))] max-sm:top-[calc(var(--top-bar)*0.4+28vw)] max-sm:size-[27vw]';
  const letters = 'text-[min(8vw,16vh)] max-sm:text-[13vw]';
  return (
    <span
      className={cn(
        'absolute inset-0 block bg-[linear-gradient(106deg,var(--one)_66.9%,var(--two)_67.1%)] rtl:bg-[linear-gradient(254deg,var(--one)_66.9%,var(--two)_67.1%)]',
        'max-sm:bg-[linear-gradient(106deg,var(--one)_49.9%,var(--two)_50.1%)] max-sm:rtl:bg-[linear-gradient(254deg,var(--one)_49.9%,var(--two)_50.1%)]',
      )}
      style={toneVars(matchTones(game.away, game.home), one === game.away)}
      data-testid="sports-backdrop"
    >
      <TeamMark team={one} className={cn(mark, 'start-[52.5%] max-sm:start-[11.5%]')} letters={letters} />
      <TeamMark team={two} className={cn(mark, 'end-[7%] max-sm:end-[11.5%]')} letters={letters} />
    </span>
  );
}
