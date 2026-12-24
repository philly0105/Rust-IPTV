import type { Page } from '@playwright/test';

/**
 * ESPN's scoreboard as Game Day (and Home, with its row of games switched on) asks for it, answered here,
 * so that no test goes outside the machine. Every league has a game on now, one later today and one that is
 * over, whenever the test runs; another day has two that are over, or two to come.
 */
export async function answerEspn(page: Page): Promise<void> {
  const headers = { 'access-control-allow-origin': '*' };
  await page.route('https://site.api.espn.com/**', (route) => {
    const url = new URL(route.request().url());
    const league = /\/sports\/[^/]+\/([^/]+)\/scoreboard/.exec(url.pathname)?.[1] ?? 'nba';
    return route.fulfill({ json: { events: games(league, url.searchParams.get('dates') ?? '') }, headers });
  });
  await page.route('https://a.espncdn.com/**', (route) => route.fulfill({ contentType: 'image/svg+xml', body: LOGO, headers }));
}

const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><circle cx="50" cy="50" r="40" fill="#fff" stroke="#888" stroke-width="8"/></svg>';

const HOUR = 3600_000;

/** ESPN's days are Eastern ones. */
const easternDay = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(ms).replaceAll('-', '');

const TEAMS: Record<string, readonly (readonly [location: string, name: string, abbreviation: string, color: string, other: string])[]> = {
  nba: [
    ['Boston', 'Celtics', 'BOS', '008348', 'ffffff'],
    ['Denver', 'Nuggets', 'DEN', '0e2240', 'fec524'],
    ['Miami', 'Heat', 'MIA', '98002e', '000000'],
    ['Utah', 'Jazz', 'UTAH', '002b5c', 'f9a01b'],
    ['Chicago', 'Bulls', 'CHI', 'ce1141', '000000'],
    ['Phoenix', 'Suns', 'PHX', '29127a', 'e56020'],
  ],
  nfl: [
    ['Green Bay', 'Packers', 'GB', '204e32', 'ffb612'],
    ['Dallas', 'Cowboys', 'DAL', '002a5c', 'b0b7bc'],
    ['Seattle', 'Seahawks', 'SEA', '002a5c', '69be28'],
    ['Buffalo', 'Bills', 'BUF', '00338d', 'd50a0a'],
    ['Las Vegas', 'Raiders', 'LV', '000000', 'a5acaf'],
    ['Miami', 'Dolphins', 'MIA', '008e97', 'fc4c02'],
  ],
  mlb: [
    ['New York', 'Yankees', 'NYY', '132448', 'c4ced4'],
    ['Seattle', 'Mariners', 'SEA', '005c5c', '0c2c56'],
    ['Houston', 'Astros', 'HOU', '002d62', 'eb6e1f'],
    ['Oakland', 'Athletics', 'OAK', '003831', 'efb21e'],
    ['San Diego', 'Padres', 'SD', '2f241d', 'ffc425'],
    ['Texas', 'Rangers', 'TEX', '003278', 'c0111f'],
  ],
  'college-football': [
    ['Michigan', 'Wolverines', 'MICH', '00274c', 'ffcb05'],
    ['Ohio State', 'Buckeyes', 'OSU', 'ba0c2f', 'a1b1b7'],
    ['Texas', 'Longhorns', 'TEX', 'af5c37', 'ffffff'],
    ['Oregon', 'Ducks', 'ORE', '044520', 'fee11a'],
    ['Alabama', 'Crimson Tide', 'ALA', '9e1632', 'ffffff'],
    ['Clemson', 'Tigers', 'CLEM', 'f56600', '522d80'],
  ],
};

type Phase = 'pre' | 'in' | 'post';
const TYPES: Record<Phase, { name: string; detail: string }> = {
  pre: { name: 'STATUS_SCHEDULED', detail: 'Scheduled' },
  in: { name: 'STATUS_IN_PROGRESS', detail: 'Top 3rd' },
  post: { name: 'STATUS_FINAL', detail: 'Final' },
};

function games(league: string, day: string): unknown[] {
  const now = Date.now();
  if (day === easternDay(now)) {
    // Never on the neighbouring day, also just before and after midnight there.
    const near = (ms: number, back: number) => (easternDay(ms) === day ? ms : now + back);
    return [game(league, day, 0, 'in', near(now - HOUR, -1000)), game(league, day, 1, 'pre', near(now + 3 * HOUR, 1000)), game(league, day, 2, 'post', near(now - 5 * HOUR, -2000))];
  }
  // Two in the afternoon there, at its winter time.
  const start = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(4, 6)) - 1, Number(day.slice(6, 8)), 19);
  const phase = start < now ? 'post' : 'pre';
  return [game(league, day, 0, phase, start), game(league, day, 1, phase, start + 2 * HOUR)];
}

function game(league: string, day: string, index: number, state: Phase, start: number): unknown {
  const teams = TEAMS[league] ?? TEAMS['nba']!;
  const { name, detail } = TYPES[state];
  const side = (homeAway: 'home' | 'away', at: number, score: number) => {
    const [location, nick, abbreviation, color, alternateColor] = teams[at % teams.length]!;
    return {
      homeAway,
      score: state === 'pre' ? '0' : String(score),
      ...(state === 'post' ? { winner: homeAway === 'home' } : {}),
      records: [{ type: 'total', summary: `${10 + at}-${4 + at}` }],
      team: {
        id: `${league}-${at}`,
        location,
        name: nick,
        abbreviation,
        displayName: `${location} ${nick}`,
        shortDisplayName: nick,
        color,
        alternateColor,
        logo: `https://a.espncdn.com/i/teamlogos/${league}/${abbreviation.toLowerCase()}.png`,
      },
    };
  };
  const date = new Date(start).toISOString();
  return {
    id: `${league}${day}${index}`,
    date,
    links: [{ rel: ['summary'], href: `https://www.espn.com/${league}/game/${day}${index}` }],
    competitions: [
      {
        date,
        timeValid: true,
        venue: { fullName: `${teams[index * 2]![0]} Arena` },
        // Both are channels of the sample portal, so the first games can be watched, and two of them at once.
        broadcasts: [{ market: 'national', names: [index > 0 ? 'Home Team Network' : league === 'mlb' ? 'ESPN2' : 'ESPN'] }],
        status: { period: 3, displayClock: '5:42', type: { name, state, completed: state === 'post', detail, shortDetail: detail } },
        competitors: [side('home', index * 2, 88 + index), side('away', index * 2 + 1, 81 + index)],
      },
    ],
  };
}
