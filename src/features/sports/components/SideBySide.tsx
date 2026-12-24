/**
 * Two to four games on now, next to each other in Multi-view. The accounts decide how many: a panel counts
 * every open stream and refuses or kicks the one past its limit, so what does not fit cannot be picked, and
 * the dialog says whose limit it is. Nothing opens before the press at its foot.
 */

import { LayoutGrid } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { listSeparator } from '@/lib/intl';

import { Button, Checkbox, Dialog, MULTIVIEW_PATH, cn, loadWall, toast, useAccountRoom, type AccountRoom } from '../deps';
import type { StreamContext } from '../hooks/useStreamContext';
import { orderStreams, streamAction } from '../lib/actions';
import type { StreamMatch } from '../lib/match';
import { clockLabel, matchUp, shortMatchUp, spokenGame } from '../lib/say';
import { MOST_GAMES, planWall, type StreamRoom, type WallGame } from '../lib/sideBySide';
import type { Game } from '../lib/types';
import { wallInput } from './GameMenu';
import { MatchTile } from './MatchArt';
import { OnOpen } from './OnOpen';

export interface GameOnNow extends WallGame {
  game: Game;
}

/** The games on now that a channel of theirs shows, each with the channels it could take. */
export function gamesToShare(games: readonly Game[], streamsOf: (game: Game) => readonly StreamMatch[] | undefined, ctx: Pick<StreamContext, 'now' | 'canRecord'>): GameOnNow[] {
  return games.flatMap((game) => {
    if (game.phase !== 'live') return [];
    const streams = orderStreams(game, streamsOf(game), ctx.now, ctx.canRecord, '').filter((m) => streamAction(game, m, ctx.now, ctx.canRecord, '')?.kind === 'watch');
    return streams.length > 0 ? [{ key: game.key, game, streams }] : [];
  });
}

const roomOf = (rooms: ReadonlyMap<string, AccountRoom>): StreamRoom => new Map([...rooms].map(([id, { max, busy }]) => [id, Math.max(0, max - busy)]));

/** The first games that fit together, up to four. */
export function gamesThatFit(games: readonly GameOnNow[], room: StreamRoom): GameOnNow[] {
  const out: GameOnNow[] = [];
  for (const g of games) {
    if (out.length === MOST_GAMES) break;
    if (planWall([...out, g], room).left.length === 0) out.push(g);
  }
  return out;
}

/** How many of them could be on at once: what the button on the page counts. */
export function useSideBySide(games: readonly GameOnNow[]): number {
  const rooms = useAccountRoom(games.length > 1);
  return useMemo(() => gamesThatFit(games, roomOf(rooms)).length, [games, rooms]);
}

function Row({ entry, on, off, channel, ctx, onToggle }: { entry: GameOnNow; on: boolean; off: boolean; channel: StreamMatch | undefined; ctx: StreamContext; onToggle(): void }) {
  const { t, i18n } = useTranslation('sports');
  const { game } = entry;
  const lang = i18n.language;
  const clock = clockLabel(game, lang, t);
  const shown = channel ?? entry.streams[0]!;
  const line = [clockLabel(game, lang, t, true), ctx.nameOf(shown), ctx.multiSource ? shown.sourceName : null].filter(Boolean).join(' · ');
  return (
    <label
      className={cn(
        '-mx-2.5 flex min-w-0 items-center gap-3.5 rounded-lg px-2.5 py-2 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-focus',
        off ? 'cursor-not-allowed opacity-45' : 'cursor-pointer hover:bg-hover active:bg-pressed',
      )}
    >
      <MatchTile game={game} />
      <span className="grid min-w-0 flex-1 gap-px">
        <span dir="auto" className="truncate text-match-parent text-ui font-semibold text-fg">
          {shortMatchUp(game, t)}
        </span>
        <span dir="auto" className="truncate text-match-parent text-body-sm text-fg-muted tabular">
          {line}
        </span>
      </span>
      <Checkbox
        checked={on}
        disabled={off}
        onChange={onToggle}
        aria-label={[spokenGame(game, lang, t), clock, ctx.nameOf(shown)].filter(Boolean).join(listSeparator(lang))}
        // The row draws the focus, and is dimmed as a whole when it cannot be picked.
        className="focus-visible:shadow-none focus-visible:outline-none disabled:opacity-100"
        data-testid="sports-pick-game"
        data-game={game.key}
      />
    </label>
  );
}

interface SideBySideProps {
  open: boolean;
  games: readonly GameOnNow[];
  ctx: StreamContext;
  onClose(): void;
}

function Picker({ open, games, ctx, onClose }: SideBySideProps) {
  const { t } = useTranslation('sports');
  const navigate = useNavigate();
  const rooms = useAccountRoom();
  const room = useMemo(() => roomOf(rooms), [rooms]);
  const [chosen, setChosen] = useState<readonly string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const byKey = useMemo(() => new Map(games.map((g) => [g.key, g])), [games]);
  // Until someone chooses, the first ones that fit; a game that ended meanwhile drops out.
  const picked = (chosen ?? gamesThatFit(games, room).map((g) => g.key)).flatMap((key) => byKey.get(key) ?? []);
  const plan = planWall(picked, room);
  const up = picked.filter((g) => plan.channels.has(g.key));
  const full = picked.length >= MOST_GAMES;
  const fits = (g: GameOnNow) => !full && planWall([...picked, g], room).left.length === 0;
  // The accounts that allow fewer streams than there are games on them.
  const limits = [...new Map(games.flatMap((g) => g.streams.map((m) => [m.sourceId, m.sourceName] as const)))].flatMap(([id, name]) => {
    const r = rooms.get(id);
    return r && r.max - r.busy < Math.min(MOST_GAMES, games.filter((g) => g.streams.some((m) => m.sourceId === id)).length) ? [{ name, ...r }] : [];
  });
  const toggle = (g: GameOnNow) => {
    const keys = picked.map((p) => p.key);
    if (!keys.includes(g.key) && !fits(g)) return;
    setChosen(keys.includes(g.key) ? keys.filter((k) => k !== g.key) : [...keys, g.key]);
  };
  const start = async () => {
    setBusy(true);
    try {
      const { fillWall, restoreWall } = await loadWall();
      const before = await fillWall(up.map((g) => wallInput(plan.channels.get(g.key)!, ctx, matchUp(g.game, t))));
      if (!before) return;
      onClose();
      void navigate(MULTIVIEW_PATH);
      // What was on the wall is not lost.
      if (before.tiles.length > 0) toast({ id: 'multiview-add', title: t('wallReplaced'), action: { label: t('multiview:undo'), onClick: () => restoreWall(before) } });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="md"
      title={t('sideBySide')}
      description={t('sideBySideHint')}
      testId="sports-side-by-side"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common:cancel')}
          </Button>
          <Button variant="primary" icon={<LayoutGrid aria-hidden size={16} />} disabled={up.length < 2} loading={busy} onClick={() => void start()} data-testid="sports-side-by-side-open">
            {t('watchGames', { count: Math.max(2, up.length) })}
          </Button>
        </>
      }
    >
      {limits.length > 0 ? (
        <ul className="mb-3 grid gap-1 rounded-lg bg-hover px-3.5 py-2.5 text-body-sm text-fg" data-testid="sports-limit">
          {limits.map((l) => (
            <li key={l.name}>
              {t('accountLimit', { source: l.name, count: l.max })}
              {l.busy > 0 ? ` ${t('accountBusy', { count: l.busy })}` : null}
            </li>
          ))}
        </ul>
      ) : null}
      <div role="group" aria-label={t('sideBySide')} className="flex flex-col">
        {games.map((g) => {
          const on = up.some((p) => p.key === g.key);
          return <Row key={g.key} entry={g} on={on} off={!on && !fits(g)} channel={plan.channels.get(g.key)} ctx={ctx} onToggle={() => toggle(g)} />;
        })}
      </div>
    </Dialog>
  );
}

export function SideBySide(props: SideBySideProps) {
  return (
    <OnOpen open={props.open}>
      <Picker {...props} />
    </OnOpen>
  );
}
