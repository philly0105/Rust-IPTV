/**
 * /sports, Game Day: the NFL, college football, NBA and MLB games of a day from ESPN's scoreboard (lib/espn.ts),
 * each with the user's channels that carry it (lib/match.ts).
 *
 * On top the game of the moment (hooks/useHeroGame.ts) with its score, its channel and Watch, over a line of all
 * the day's games to jump between them. Below it what the page lists: every sport, the followed teams or one
 * league, the Eastern day ESPN files games under (a week either way), and the filters. The league
 * (`?league=nba`), the day (`?day=YYYY-MM-DD`) and the game picked for the top (`?game=nfl:401…`) live in the URL;
 * the defaults leave their parameter out, a URL without a league opens the one picked last, and a day picked in an
 * earlier run of the app opens today (paths.ts). The filters, the followed teams and whether scores show are kept
 * across visits; the search is not.
 *
 * Then the games: On now (whatever day is picked: games in progress from today and yesterday, whose late games run
 * past midnight), Coming up and Finished, so a game never shows twice, with the followed teams' first. Every
 * league's games for the day are fetched (four small answers) and matched, so the chips can count them and a press
 * on one shows its games at once.
 *
 * With scores off, everything below the matching sees the games without them (lib/spoilers.ts).
 */

import { CalendarX2, LayoutGrid, SearchX, Star, TriangleAlert, Tv } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';

import type { ChannelQuality, Settings } from '@/api/types';
import { NoSourcesState, useNoSourcesAdding } from '@/features/sources/components/NoSourcesState';
import { channelQuality, qualityOrder } from '@/lib/channelQuality';

import { ChannelsDialog } from '../components/ChannelsDialog';
import { GameCard } from '../components/GameCard';
import { GameHero, GameHeroSkeleton, HeroMessage } from '../components/GameHero';
import { GameMenu, type GameMenuRequest } from '../components/GameMenu';
import { GameTools, ThumbFilters, type GameToolsProps } from '../components/GameTools';
import { LEAGUE_KEYS, type View } from '../components/LeagueFilter';
import { PageFoot } from '../components/PageFoot';
import type { StripGame } from '../components/ScoreStrip';
import { SideBySide, gamesToShare, useSideBySide } from '../components/SideBySide';
import { CARD_GRID, SportsSkeleton } from '../components/SportsSkeleton';
import { QUALITY_LABEL } from '../components/StreamList';
import { MyTeams } from '../components/TeamMarks';
import { TeamPicker } from '../components/TeamPicker';
import { WeekSearch } from '../components/WeekSearch';
import {
  Button,
  EmptyState,
  ErrorState,
  SearchEverythingLink,
  SectionHeader,
  TEXT_LINK,
  intlLocale,
  motionOff,
  playingId,
  useNow,
  useSettingsValue,
  useShell,
  useToast,
  useVisibleSources,
} from '../deps';
import { followsGame, noteTeams, useFollowedTeams } from '../hooks/useFollowedTeams';
import { useGameStreams } from '../hooks/useGameStreams';
import { useLiveGames, useSportsDay } from '../hooks/useGames';
import { useHeroGame } from '../hooks/useHeroGame';
import { setPref, usePref } from '../hooks/usePrefs';
import { playingGame, useStreamContext, type StreamContext } from '../hooks/useStreamContext';
import { gameOffer } from '../lib/actions';
import { etDate, etDays } from '../lib/espn';
import { followedFirst } from '../lib/featured';
import { filterGames, gameMatchesQuery, leagueCounts, sectionGames } from '../lib/filter';
import type { StreamMatch } from '../lib/match';
import { gamesToShow } from '../lib/spoilers';
import { LEAGUES, type Game, type League } from '../lib/types';
import {
  pickDay,
  readDay,
  readHdOnly,
  readLeague,
  readMyTeamsOnly,
  readRememberedLeague,
  readStreamsOnly,
  rememberLeague,
  writeHdOnly,
  writeMyTeamsOnly,
  writeStreamsOnly,
} from '../paths';

const DAY_PANEL = 'sports-day';

/** What the quality filter turns on: Full HD (1080p) and up. */
const QUALITY_FLOOR: ChannelQuality = 'fhd';

const selectMinQuality = (s: Settings) => s.liveMinQuality ?? null;

/**
 * The streams whose channel name marks no quality below {@link QUALITY_FLOOR}. A name that marks none
 * stays, as Live TV keeps untagged channels by default: most per-game event channels name no quality.
 */
function atFloor(streams: ReadonlyMap<string, StreamMatch[]>): ReadonlyMap<string, StreamMatch[]> {
  const out = new Map<string, StreamMatch[]>();
  for (const [key, list] of streams) {
    out.set(
      key,
      list.filter((m) => {
        const q = channelQuality(m.channel.name);
        return q === null || qualityOrder(q) >= qualityOrder(QUALITY_FLOOR);
      }),
    );
  }
  return out;
}

interface Streams {
  streams: readonly StreamMatch[] | undefined;
  loading: boolean;
}

interface GridProps {
  games: readonly Game[];
  streamsOf(game: Game): Streams;
  showStreams: boolean;
  showLeague: boolean;
  playing: string | null;
  current: string | null;
  ctx: StreamContext;
  onShow(game: Game, keys: boolean): void;
  onMenu(game: Game, pos: { x: number; y: number }): void;
}

function Section({ id, title, action, ...grid }: GridProps & { id: string; title: string; action?: ReactNode }) {
  const { games, streamsOf, playing, current, ...rest } = grid;
  if (games.length === 0) return null;
  return (
    <section aria-labelledby={`sports-${id}-heading`} className="flex flex-col gap-3" data-testid={`sports-${id}`}>
      {/* On a phone a button too long to share the line with the heading takes the next one, whole. */}
      <SectionHeader id={`sports-${id}-heading`} title={title} count={games.length} action={action} className="max-sm:flex-wrap max-sm:[&>div]:grow" />
      <ul className={CARD_GRID} data-testid="sports-grid" data-skip-target="first">
        {games.map((g) => {
          const { streams, loading } = streamsOf(g);
          return <GameCard key={g.key} game={g} streams={streams} streamsLoading={loading} playing={g.key === playing} current={g.key === current} {...rest} />;
        })}
      </ul>
    </section>
  );
}

export function SportsPage() {
  const { t, i18n } = useTranslation('sports');
  const { setHeader } = useShell();
  const title = t('title');
  useLayoutEffect(() => {
    setHeader({ title, bare: true });
  }, [setHeader, title]);

  const now = useNow();
  const today = etDate(now);
  // The window moves with the Eastern date, not with every tick of the clock.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const days = useMemo(() => etDays(now, 7, 7), [today]);

  const [params, setParams] = useSearchParams();
  const setUrl = useCallback(
    (change: Partial<Record<'day' | 'league' | 'game', string | null>>) =>
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          for (const [key, value] of Object.entries(change)) {
            if (value) p.set(key, value);
            else p.delete(key);
          }
          return p;
        },
        { replace: true },
      ),
    [setParams],
  );
  const day = readDay(params.get('day'), days, today);
  // The URL's league, else the one picked last (a page opened from the bar names none).
  const [remembered, setRemembered] = useState(readRememberedLeague);
  const league = params.has('league') ? readLeague(params.get('league')) : remembered;
  const followed = useFollowedTeams();
  const [myTeamsOnly, setMyTeamsOnly] = useState(readMyTeamsOnly);
  // With no team followed there is nothing to show of them, and it is off again when the last one goes: following
  // a team later must not hide every other game at once.
  useEffect(() => {
    if (followed.size === 0 && myTeamsOnly) {
      writeMyTeamsOnly(false);
      setMyTeamsOnly(false);
    }
  }, [followed.size, myTeamsOnly]);
  const view: View = myTeamsOnly && followed.size > 0 && !params.has('league') ? 'mine' : league;

  const [query, setQuery] = useState('');
  const search = query.trim();
  const [streamsOnly, setStreamsOnly] = useState(readStreamsOnly);
  const scores = !usePref('hideScores');
  // "1080p+" is the page's own filter, kept on this device: it never changes Live TV's quality filter, which hides
  // channels everywhere. That one, set on Live TV, the core applies to every channel list the page reads; while it
  // hides everything below 1080p (Full HD or 4K only) the chip shows as on, and says where to change it.
  const { toast } = useToast();
  const liveMin = useSettingsValue(selectMinQuality).data ?? null;
  const liveFloor = liveMin === 'fhd' || liveMin === 'uhd';
  const [hdOnly, setHdOnly] = useState(readHdOnly);
  const qualityLabel = QUALITY_LABEL[QUALITY_FLOOR];

  const sources = useVisibleSources();
  const sourceCount = sources.data?.length ?? 0;
  const hasSources = sourceCount > 0;
  // The banner stays while its add dialog is open: the new source is listed before its import
  // runs, and dropping the banner then would close the dialog mid-import.
  const adding = useNoSourcesAdding();
  const noSources = (sources.data !== undefined && !hasSources) || adding;

  const allLive = useLiveGames(LEAGUES);
  const allDay = useSportsDay(day, LEAGUES);
  useEffect(() => noteTeams([...allLive.games, ...allDay.games]), [allLive.games, allDay.games]);
  const dayKeys = useMemo(() => new Set(allDay.games.map((g) => g.key)), [allDay.games]);
  // Live games the day list also holds share its matches; the others (yesterday's late games, or
  // every live game while another day is picked) get a pass of their own, over their own window. The
  // search and the chips only choose among them, so neither ever moves the guide window the matching reads.
  const liveOnly = useMemo(() => allLive.games.filter((g) => !dayKeys.has(g.key)), [allLive.games, dayKeys]);
  const dayStreams = useGameStreams(allDay.games, hasSources);
  const liveStreams = useGameStreams(liveOnly, hasSources);
  // Part of the channel index failed: a game with no stream may have one the page couldn't look through.
  const streamsError = hasSources ? (dayStreams.error ?? liveStreams.error ?? null) : null;
  // Part of the guide failed: games still match by channel name, and the page says so once, quietly.
  const guideError = hasSources && streamsError === null ? (dayStreams.guideError ?? liveStreams.guideError ?? null) : null;
  const retryStreams = () => {
    dayStreams.retry();
    liveStreams.retry();
  };
  const ctx = useStreamContext(now, sourceCount, hdOnly, streamsError !== null);
  // Live TV's filter has already left the lower qualities out of the index.
  const floorStreams = hdOnly && !liveFloor;
  const dayMatches = useMemo(() => (floorStreams ? atFloor(dayStreams.streams) : dayStreams.streams), [floorStreams, dayStreams.streams]);
  const liveMatches = useMemo(() => (floorStreams ? atFloor(liveStreams.streams) : liveStreams.streams), [floorStreams, liveStreams.streams]);
  const matching = sources.isPending || dayStreams.loading || liveStreams.loading;
  const streamsOf = useCallback(
    (g: Game): Streams => {
      const inDay = dayKeys.has(g.key);
      return { streams: (inDay ? dayMatches : liveMatches).get(g.key), loading: sources.isPending || (inDay ? dayStreams.loading : liveStreams.loading) };
    },
    [dayKeys, dayMatches, liveMatches, sources.isPending, dayStreams.loading, liveStreams.loading],
  );
  const matchesOf = useCallback((g: Game) => streamsOf(g).streams, [streamsOf]);
  const hasStream = (g: Game) => (matchesOf(g)?.length ?? 0) > 0;

  // From here on the games are what the page may tell about them.
  const everyLive = useMemo(() => gamesToShow(allLive.games, scores), [allLive.games, scores]);
  const everyDay = useMemo(() => gamesToShow(allDay.games, scores), [allDay.games, scores]);
  const inView = useCallback((g: Game) => view === null || (view === 'mine' ? followsGame(followed, g) : g.league === view), [view, followed]);
  const follows = useCallback((g: Game) => followsGame(followed, g), [followed]);

  // Nothing is hidden for want of a stream until matching is done, or where there is nothing to match or
  // the channels couldn't be read.
  const filterStreams = streamsOnly && hasSources && !matching && streamsError === null;
  const found = useMemo(() => {
    const keep = (list: readonly Game[]) => list.filter((g) => inView(g) && gameMatchesQuery(g, query));
    return sectionGames(keep(everyLive), keep(everyDay));
  }, [everyLive, everyDay, inView, query]);
  const shown = (list: Game[]) => followedFirst(filterStreams ? list.filter(hasStream) : list, follows);
  const live = shown(found.live);
  const upcoming = shown(found.upcoming);
  const final = shown(found.final);
  const dayInView = everyDay.filter(inView);

  const { loading, error, refetch, failedLeagues } = allDay;
  const failed = error !== null && error !== undefined;
  const noGames = allDay.games.length === 0;
  // Nothing counted yet (the day still loading, or ESPN failed with nothing to show): no number, not a 0.
  const uncounted = noGames && (loading || failed);
  const watchable = hasSources && !matching && !uncounted && streamsError === null ? [...found.live, ...found.upcoming, ...found.final].filter(hasStream).length : undefined;

  // A league that failed with no games kept has no count either; the others still have theirs. While a
  // team search is on, the chips count the games it finds, as On my channels does: one kind of number.
  const counts = useMemo(() => {
    if (uncounted) return undefined;
    const all: Partial<Record<League, number>> = leagueCounts(filterGames(allDay.games, null, query));
    for (const l of failedLeagues) delete all[l];
    return all;
  }, [uncounted, allDay.games, failedLeagues, query]);
  const liveLeagues = useMemo(() => new Set<League>(filterGames(allLive.games, null, query).map((g) => g.league)), [allLive.games, query]);
  const mineCount = useMemo(
    () => (followed.size > 0 ? new Set([...allLive.games, ...allDay.games].filter((g) => followsGame(followed, g) && gameMatchesQuery(g, query)).map((g) => g.key)).size : undefined),
    [allLive.games, allDay.games, followed, query],
  );

  // The top of the page. Its line of games is the whole day, whatever is listed below.
  const everyGame = useMemo(() => {
    const all = sectionGames(everyLive, everyDay);
    return [all.live, all.upcoming, all.final].flatMap((list) => followedFirst(list, follows));
  }, [everyLive, everyDay, follows]);
  const playing = playingGame(ctx, everyGame, matchesOf);
  const listed = useMemo(() => {
    const mine = day === today ? everyGame.filter(inView) : dayInView;
    return mine.length > 0 ? mine : everyGame.filter(inView);
    // The day's games in the view follow from the rest.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [everyGame, everyDay, inView, day, today]);
  const canWatch = (g: Game) => (g.phase === 'final' ? gameOffer(g, matchesOf(g), ctx, '').action !== null : hasStream(g));
  const asked = params.get('game');
  const hero = useHeroGame({ all: everyGame, listed, view: `${day} ${view}`, asked, loading: loading && noGames, matching: sources.isPending || (hasSources && matching), playing, follows, hasChannel: canWatch });
  // What starts to play takes the place of the game that was asked for before. What played already when that was
  // asked for does not: which game it is comes out only once the channels are looked through.
  const on = playingId(ctx.playing);
  const since = useRef({ asked, on });
  useEffect(() => {
    if (since.current.asked !== asked) since.current = { asked, on };
    else if (since.current.on !== on && playing !== null && asked !== null && asked !== playing) setUrl({ game: null });
  }, [on, playing, asked, setUrl]);
  const strip = useMemo<StripGame[]>(() => {
    const first = everyGame.filter((g) => g.key === playing);
    return [...first, ...everyGame.filter((g) => g.key !== playing)].map((game) => {
      const best = gameOffer(game, matchesOf(game), ctx, '').best;
      return { game, channel: best && ctx.nameOf(best) };
    });
  }, [everyGame, playing, matchesOf, ctx]);

  // A day, league or filter changed part way down a long list would open the new one part way down too: the shell's
  // scroll memory only starts a new page at the top. While the tools hold on under the bar, the page goes back to
  // where the list begins, with the tools where they are.
  const tools = useRef<HTMLDivElement>(null);
  const backToStart = () => {
    const bar = tools.current;
    const main = bar?.closest<HTMLElement>('#main');
    const place = bar?.previousElementSibling;
    if (!bar || !main || !place) return;
    const past = place.getBoundingClientRect().top - bar.getBoundingClientRect().top;
    if (past < 0) main.scrollTop += past;
  };
  const pageRef = useRef<HTMLDivElement>(null);
  const focusOn = useRef<string | null>(null);
  const showGame = useCallback(
    (game: Game, keys = false) => {
      focusOn.current = keys ? game.key : null;
      setUrl({ game: game.key });
      const page = pageRef.current;
      page?.closest<HTMLElement>('#main')?.scrollTo?.({ top: 0, behavior: motionOff() ? 'auto' : 'smooth' });
    },
    [setUrl],
  );
  // From the keyboard the focus goes along, once the picture is this game's: the router shows it some frames after
  // the press, and until then the buttons there are the last game's.
  useEffect(() => {
    if (hero === null || focusOn.current !== hero.key) return;
    focusOn.current = null;
    pageRef.current?.querySelector<HTMLElement>('[data-hero-actions] button, [data-hero-actions] a')?.focus({ preventScroll: true });
  });

  const [picking, setPicking] = useState<'teams' | 'view' | null>(null);
  const pickView = (next: View) => {
    if (next === 'mine' && followed.size === 0) {
      // No team to show yet: which ones, first.
      setPicking('view');
      return;
    }
    backToStart();
    const mine = next === 'mine';
    writeMyTeamsOnly(mine);
    setMyTeamsOnly(mine);
    const one = mine ? null : next;
    rememberLeague(one);
    setRemembered(one);
    setUrl({ league: one, game: null });
  };
  const pickTheDay = (next: string) => {
    backToStart();
    pickDay(next);
    setUrl({ day: next === today ? null : next, game: null });
  };
  const toggleStreamsOnly = (on: boolean) => {
    writeStreamsOnly(on);
    setStreamsOnly(on);
  };
  const clearFilters = () => {
    setQuery('');
    toggleStreamsOnly(false);
    pickView(null);
  };

  // A question the picked day cannot answer (a searched team, or one of theirs, does not play) can look through the
  // days after it, on a press (up to 28 scoreboards), and a game found there opens its day.
  const [weekSearch, setWeekSearch] = useState<string | null>(null);
  const question = search !== '' ? `?${search}` : view === 'mine' ? 'mine' : null;
  if (weekSearch !== null && weekSearch !== question && !(weekSearch.startsWith('?') && question?.startsWith('?'))) setWeekSearch(null);
  const dayAt = days.indexOf(day);
  const weekDays = useMemo(() => days.slice(dayAt + 1, dayAt + 8), [days, dayAt]);
  const ahead = useMemo(() => days.filter((d) => d >= today), [days, today]);
  const inQuestion = useCallback((g: Game) => (search !== '' ? gameMatchesQuery(g, search) : followsGame(followed, g)), [search, followed]);
  const openWeekGame = (g: Game) => {
    backToStart();
    pickDay(g.etDate);
    const otherView = view !== null && !inView(g);
    if (otherView) {
      writeMyTeamsOnly(false);
      setMyTeamsOnly(false);
      rememberLeague(null);
      setRemembered(null);
    }
    // One update for all, or the second would bring back what the first took out.
    setUrl({ day: g.etDate === today ? null : g.etDate, game: g.key, ...(otherView ? { league: null } : {}) });
  };

  const [menu, setMenu] = useState<GameMenuRequest | null>(null);
  const openMenu = useCallback((game: Game, pos: { x: number; y: number }) => setMenu({ game, pos }), []);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [channelsOf, setChannelsOf] = useState<Game | null>(null);
  const openChannels = useCallback((game: Game) => setChannelsOf(game), []);
  const closeChannels = useCallback(() => setChannelsOf(null), []);
  // Side by side: the games on now that the page lists, as many as the accounts allow at once.
  const toShare = useMemo(() => gamesToShare(live, matchesOf, ctx), [live, matchesOf, ctx]);
  const together = useSideBySide(toShare);
  const [sharing, setSharing] = useState(false);
  const [sheet, setSheet] = useState(false);
  const closeSharing = useCallback(() => setSharing(false), []);

  // A league that failed while others answered is named, so its missing games and count are explained.
  const failedNames = failedLeagues.map((l) => t(LEAGUE_KEYS[l]));
  const errorTitle =
    failedNames.length > 0 && failedNames.length < LEAGUES.length
      ? t('errorLeague', { league: new Intl.ListFormat(intlLocale(i18n.language), { type: 'conjunction' }).format(failedNames) })
      : t('errorTitle');

  const grid = {
    streamsOf,
    showStreams: hasSources,
    showLeague: view === null || view === 'mine',
    playing,
    current: hero?.key ?? null,
    ctx,
    onShow: showGame,
    onMenu: openMenu,
  };
  const onNow = (
    <Section
      id="live"
      title={t('shell:railOnNow')}
      games={live}
      action={
        together > 1 ? (
          <Button icon={<LayoutGrid aria-hidden size={16} />} onClick={() => setSharing(true)} className="max-sm:grow" data-testid="sports-share">
            {t('watchGames', { count: together })}
          </Button>
        ) : undefined
      }
      {...grid}
    />
  );
  // The games on now lead a day that one of them belongs to; another day's games come before them.
  const liveFirst = day === today || live.some((g) => dayKeys.has(g.key));

  const searchWeek = (label: string) =>
    weekDays.length > 0 ? (
      <Button size="sm" variant="secondary" onClick={() => setWeekSearch(question)} data-testid="sports-search-week">
        {label}
      </Button>
    ) : undefined;
  let body: ReactNode;
  if (noGames && loading) {
    body = <SportsSkeleton label={t('loading')} />;
  } else if (noGames && hero === null) {
    // The top of the page says it, with what to do about it.
    body = weekSearch !== null ? <WeekSearch days={weekDays} today={today} finds={inQuestion} query={search || null} onPick={openWeekGame} /> : null;
  } else if (noGames && failed) {
    body = <ErrorState size="inline" error={error} title={t('errorTitle')} hint={t('errorHint')} onRetry={refetch} />;
  } else if (noGames) {
    body = <EmptyState size="inline" icon={<CalendarX2 />} title={t('emptyDay')} description={t('emptyDayHint')} />;
  } else if (view !== null && view !== 'mine' && dayInView.length === 0 && failedLeagues.includes(view)) {
    body = <ErrorState size="inline" error={error} title={errorTitle} hint={t('errorHint')} onRetry={refetch} />;
  } else if (search !== '' && filterGames(dayInView, null, search).length === 0) {
    // The search names no game of the day: the question is mostly when the team plays next.
    body =
      weekSearch !== null ? (
        <WeekSearch days={weekDays} today={today} finds={inQuestion} query={search} onPick={openWeekGame} />
      ) : (
        <EmptyState
          size="inline"
          icon={<SearchX />}
          title={t('noTeamGame', { query: search })}
          description={weekDays.length > 0 ? t('noTeamGameHint') : t('noMatchesHint')}
          action={searchWeek(t('searchWeek')) ?? <SearchEverythingLink query={query} size="sm" />}
        />
      );
  } else if (view === 'mine' && dayInView.length === 0) {
    body =
      weekSearch !== null ? (
        <WeekSearch days={weekDays} today={today} finds={inQuestion} query={null} onPick={openWeekGame} />
      ) : (
        <EmptyState size="inline" icon={<Star />} title={t('noMyTeamsDay')} description={weekDays.length > 0 ? t('noTeamGameHint') : t('emptyDayHint')} action={searchWeek(t('searchWeekMine'))} />
      );
  } else if (view !== null && dayInView.length === 0) {
    // The league has no games that day: nothing was filtered, so there is nothing to clear.
    body = (
      <EmptyState
        size="inline"
        icon={<CalendarX2 />}
        title={t('emptyLeagueDay', { league: view === 'mine' ? t('myTeams') : t(LEAGUE_KEYS[view]) })}
        description={t('emptyLeagueDayHint')}
        action={
          <Button size="sm" variant="secondary" onClick={() => pickView(null)} data-testid="sports-all-leagues">
            {t('showAllLeagues')}
          </Button>
        }
      />
    );
  } else if (upcoming.length + final.length === 0 && !live.some((g) => dayKeys.has(g.key))) {
    // Every game of the day is filtered away; On now may still show games of today or yesterday.
    body = (
      <EmptyState
        size="inline"
        icon={<SearchX />}
        title={t('noMatches')}
        description={t('noMatchesHint')}
        action={
          <Button size="sm" variant="secondary" onClick={clearFilters} data-testid="sports-clear-filters">
            {t('clearFilters')}
          </Button>
        }
      />
    );
  } else {
    body = (
      <>
        {/* A league that failed while others answered: its last good games stay, with a way to ask again. */}
        {failed ? <ErrorState size="inline" error={error} title={errorTitle} hint={t('errorHint')} onRetry={refetch} /> : null}
        <Section id="upcoming" title={t('upcoming')} games={upcoming} {...grid} />
        <Section id="final" title={t('finalGames')} games={final} {...grid} />
      </>
    );
  }

  const toolsProps: GameToolsProps = {
    onSheet: setSheet,
    view,
    onView: pickView,
    counts,
    mine: mineCount,
    live: liveLeagues,
    days,
    day,
    today,
    onDay: pickTheDay,
    dayPanel: DAY_PANEL,
    query,
    onQuery: setQuery,
    scores,
    onScores: (on) => setPref('hideScores', !on),
    watchable: hasSources
      ? {
          on: streamsOnly,
          label: t('withStreamsFilter'),
          hint: t('withStreamsHint'),
          count: watchable,
          toggle: () => {
            backToStart();
            toggleStreamsOnly(!streamsOnly);
          },
        }
      : null,
    quality: hasSources
      ? {
          on: hdOnly || liveFloor,
          label: `${qualityLabel}+`,
          hint: liveFloor ? t('qualityLiveOn', { quality: qualityLabel }) : t('qualityHint', { quality: qualityLabel }),
          toggle: () => {
            // Live TV's filter is on: the chip can't loosen it from here, so a press (or a tap,
            // with no tooltip to read) says where it is set.
            if (liveFloor) {
              toast({ title: t('qualityLiveOn', { quality: qualityLabel }) });
              return;
            }
            backToStart();
            writeHdOnly(!hdOnly);
            setHdOnly(!hdOnly);
          },
        }
      : null,
  };

  return (
    <div ref={pageRef} className="relative isolate flex min-h-full shrink-0 flex-col pb-6" data-testid="sports-page">
      {/* C16: the page's single h1; the picture's words name the game. */}
      <h1 className="sr-only">{title}</h1>
      {hero ? (
        <GameHero
          game={hero}
          strip={strip}
          streams={matchesOf(hero)}
          streamsLoading={streamsOf(hero).loading}
          showStreams={hasSources}
          ctx={ctx}
          playing={playing}
          today={today}
          onChoose={(game) => setUrl({ game })}
          onChannels={openChannels}
          onMenu={openMenu}
        />
      ) : everyGame.length > 0 || (noGames && loading) || allLive.loading ? (
        <GameHeroSkeleton />
      ) : failed ? (
        <HeroMessage title={t('errorTitle')} text={t('errorHint')} error={error} onRetry={refetch} />
      ) : (
        <HeroMessage title={day === today ? t('noGamesToday') : t('emptyDay')} text={t('emptyDayHint')}>
          {followed.size > 0 && view === 'mine' ? searchWeek(t('searchWeekMine')) : null}
        </HeroMessage>
      )}
      <GameTools ref={tools} {...toolsProps} />
      <div className="flex min-w-0 flex-1 flex-col gap-8 px-(--page-gutter) pt-4">
        {noSources ? (
          // One short row over the day's games, which still list without a source.
          <NoSourcesState layout="banner" icon={<Tv />} title={t('noSourcesTitle')} description={t('noSourcesHint')} testId="sports-add-source" stateTestId="sports-no-sources" stay />
        ) : null}
        {streamsError !== null && everyGame.length > 0 ? (
          // One message for the page, not "none of your channels" on every card: the cards say they couldn't check.
          <ErrorState size="inline" error={streamsError} title={t('streamsErrorTitle')} onRetry={retryStreams} />
        ) : null}
        {guideError !== null && everyGame.length > 0 ? (
          <p role="status" className="flex items-start gap-2 text-body-sm text-fg-muted" data-testid="sports-guide-failed">
            <TriangleAlert aria-hidden size={14} className="mt-px shrink-0 text-warning" />
            <span>
              {t('guideErrorNote')}{' '}
              <button type="button" className={TEXT_LINK} onClick={retryStreams} data-testid="sports-guide-retry">
                {t('common:retry')}
              </button>
            </span>
          </p>
        ) : null}
        {view === 'mine' ? <MyTeams onEdit={() => setPicking('teams')} /> : null}
        {liveFirst ? onNow : null}
        <div role="tabpanel" id={`${DAY_PANEL}-${day}`} aria-labelledby={`${DAY_PANEL}-tab-${day}`} className="flex min-w-0 flex-col gap-8 empty:hidden" data-testid="sports-day-panel">
          {body}
        </div>
        {liveFirst ? null : onNow}
        <PageFoot />
      </div>
      <ThumbFilters tools={tools} open={sheet} {...toolsProps} />
      <GameMenu
        request={menu}
        streams={menu ? matchesOf(menu.game) : undefined}
        ctx={ctx}
        current={menu !== null && menu.game.key === hero?.key}
        onShow={showGame}
        onChannels={openChannels}
        onClose={closeMenu}
      />
      <ChannelsDialog
        game={channelsOf}
        streams={channelsOf ? matchesOf(channelsOf) : undefined}
        loading={channelsOf !== null && streamsOf(channelsOf).loading}
        ctx={ctx}
        playing={channelsOf !== null && channelsOf.key === playing}
        onClose={closeChannels}
      />
      <SideBySide open={sharing} games={toShare} ctx={ctx} onClose={closeSharing} />
      <TeamPicker
        open={picking !== null}
        games={everyGame}
        days={ahead}
        onClose={() => {
          const forView = picking === 'view';
          setPicking(null);
          if (forView && followed.size > 0) pickView('mine');
        }}
      />
    </div>
  );
}
