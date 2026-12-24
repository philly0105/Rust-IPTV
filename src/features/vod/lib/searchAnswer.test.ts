import { describe, expect, it } from 'vitest';

import type { Channel, GuideSearchHit, SeriesItem, VodItem } from '@/api/types';

import type { SearchGroup, SearchHit } from './search';
import { bestAnswer, fitOf, foldProgrammes, leadingProgrammes, nearMisses, nearProbes, programmesByDay, slips, type ProgrammeRow } from './searchAnswer';

const HOUR = 3_600_000;
const NOW = new Date(2026, 9, 14, 20, 0).getTime();

const airing = (title: string, startsIn: number, channel = 'one', hours = 1): GuideSearchHit => ({
  ref: { sourceId: 's', contentType: 'live', itemId: channel },
  channelName: `Channel ${channel}`,
  program: {
    channelId: channel,
    title,
    start: new Date(NOW + startsIn * HOUR).toISOString(),
    end: new Date(NOW + (startsIn + hours) * HOUR).toISOString(),
  },
});

const channel = (name: string, number?: number): SearchHit => {
  const ref = { sourceId: 's', contentType: 'live' as const, itemId: name };
  const item: Channel = { ref, name, categoryId: '', isRadio: false, ...(number !== undefined ? { number } : {}) } as Channel;
  return { key: name, group: 'live', ref, title: name, sourceId: 's', sourceName: 'S', item };
};
const title = (name: string, kind: 'movies' | 'series' = 'movies', sourceId = 's', year?: number): SearchHit => {
  const ref = { sourceId, contentType: kind === 'movies' ? ('movie' as const) : ('series' as const), itemId: name };
  const item = { ref, title: year ? `${name} (${year})` : name, titleBase: name, categoryId: 'c', ...(year ? { year } : {}) } as VodItem | SeriesItem;
  return { key: `${sourceId}|${name}`, group: kind, ref, title: item.title, sourceId, sourceName: sourceId, item };
};
const groups = (...hits: SearchHit[]): SearchGroup[] =>
  (['movies', 'series', 'live'] as const).map((kind) => ({ kind, hits: hits.filter((h) => h.group === kind) })).filter((g) => g.hits.length > 0);

const answer = (query: string, hits: SearchHit[], programmes: ProgrammeRow[] = [], more: { locked?: string[]; known?: string[] } = {}) => {
  const best = bestAnswer({
    groups: groups(...hits),
    programmes,
    query,
    locked: (h) => !!more.locked?.includes(h.title),
    known: (h) => !!more.known?.includes(h.title),
  });
  return best && (best.kind === 'programme' ? best.row.hit.program.title : best.hit.title);
};

describe('fitOf', () => {
  it('ranks the whole name over its beginning, a word, and the inside of one', () => {
    expect(['Harbor', 'Harbor Nine', 'Black Harbor', 'Newharbor', 'Tide'].map((n) => fitOf(n, 'harbor'))).toEqual([5, 4, 3, 2, 0]);
  });

  it('compares words, not case, accents or punctuation, and takes them in any order', () => {
    expect(fitOf('AMÉLIE', 'amelie')).toBe(5);
    expect(fitOf('Spider-Man: No Way Home', 'spider man')).toBe(4);
    expect(fitOf('Harbor Nine', 'nin har')).toBe(3);
    expect(fitOf('Harbor Nine', '  ')).toBe(0);
  });
});

describe('programme rows', () => {
  it('folds one airing on several channels into a row that keeps every place in the list', () => {
    const rows = foldProgrammes([airing('Harbor Nine', 0, 'one'), airing('harbor nine ', 0, 'two'), airing('Harbor Nine', 1, 'one')]);
    expect(rows.map((r) => [r.hit.ref.itemId, r.index, r.also.map((a) => [a.hit.ref.itemId, a.index])])).toEqual([
      ['one', 0, [['two', 1]]],
      ['one', 2, []],
    ]);
  });

  it('groups rows by the local day they start on', () => {
    const days = programmesByDay(foldProgrammes([airing('A', 0), airing('B', 3.5), airing('C', 4.5)]));
    expect(days.map((d) => d.rows.map((r) => r.hit.program.title))).toEqual([['A', 'B'], ['C']]);
  });

  it('leads with the best fit, then the soonest, every title once before any repeat, and nothing that is over', () => {
    const rows = foldProgrammes([
      airing('Harbor One News', -2),
      airing('Black Harbor', 0),
      airing('Harbor One News', 1),
      airing('Harbor One News', 2),
      airing('Harbor Nine', 3),
    ]);
    expect(leadingProgrammes(rows, 'harbor', NOW).map((r) => `${r.hit.program.title} ${(r.at - NOW) / HOUR}`)).toEqual([
      'Harbor One News 1',
      'Harbor Nine 3',
      'Black Harbor 0',
      'Harbor One News 2',
    ]);
  });
});

describe('bestAnswer', () => {
  const programme = (name: string) => leadingProgrammes(foldProgrammes([airing(name, 0)]), name, NOW);

  it('takes the best fit; a title wins a tie with a channel, a channel one with a programme', () => {
    expect(answer('harbor', [title('Black Harbor'), title('Harbor Nine', 'series'), channel('Harbor One')])).toBe('Harbor Nine');
    expect(answer('harbor one', [title('Black Harbor'), channel('Harbor One')])).toBe('Harbor One');
    expect(answer('harbor one', [channel('Harbor One')], programme('Harbor One'))).toBe('Harbor One');
    expect(answer('evening news', [title('News of the World')], programme('Evening News'))).toBe('Evening News');
  });

  it('prefers what the user has already among equals, but not over a better fit', () => {
    expect(answer('harbor', [title('Harbor Nine', 'series'), channel('Harbor One')], [], { known: ['Harbor One'] })).toBe('Harbor One');
    expect(answer('harbor nine', [title('Harbor Nine', 'series'), channel('Harbor One')], [], { known: ['Harbor One'] })).toBe('Harbor Nine');
  });

  it('leaves the country tag out of a channel name', () => {
    expect(answer('espn', [title('An ESPN Story'), channel('US| ESPN')])).toBe('US| ESPN');
  });

  it('answers a number with the channel at that number', () => {
    expect(answer('12', [title('12 Monkeys'), channel('Harbor One', 12)])).toBe('Harbor One');
  });

  it('never shows a title that asks for the PIN', () => {
    expect(answer('harbor', [title('Harbor Nine'), title('Black Harbor')], [], { locked: ['Harbor Nine'] })).toBe('Black Harbor');
    expect(answer('harbor', [title('Harbor Nine')], [], { locked: ['Harbor Nine'] })).toBeUndefined();
  });

  it('names the copies of the title in other sources', () => {
    const best = bestAnswer({
      groups: groups(title('Dune', 'movies', 'a', 2021), title('Dune', 'movies', 'b', 2021), title('Dune', 'movies', 'b', 1984)),
      programmes: [],
      query: 'dune',
      locked: () => false,
      known: () => false,
    });
    expect(best?.kind === 'title' && [best.hit.sourceId, best.others.map((o) => o.sourceId)]).toEqual(['a', ['b']]);
  });

  it('has no answer without results', () => {
    expect(answer('harbor', [])).toBeUndefined();
  });
});

describe('near misses', () => {
  it('counts a missing, an added, a wrong and two swapped letters as one slip each', () => {
    expect([slips('harbr', 'harbor'), slips('harboor', 'harbor'), slips('hatbor', 'harbor'), slips('hrabor', 'harbor'), slips('', 'abc')]).toEqual([1, 1, 1, 1, 3]);
  });

  it('asks for the beginning of the longest word, then its end, and for nothing when it is short', () => {
    expect(nearProbes('the harbr')).toEqual(['har', 'arbr']);
    expect(nearProbes('abc')).toEqual([]);
  });

  it('offers a word or a whole name near what was typed, nearest first', () => {
    expect(nearMisses('harbr', ['Harbor Nine', 'Black Harbor', 'Harper Hall'])).toEqual(['Harbor']);
    expect(nearMisses('glas harbor bluse', ['Glass Harbor Blues', 'Black Harbor'])).toEqual(['Glass Harbor Blues']);
    expect(nearMisses('hav', ['Harbor'])).toEqual([]);
  });
});
