/**
 * B4-vod review round 2.
 * D16: a row that scrolls sideways has something in it that takes focus (axe
 * scrollable-region-focusable); the cast does not scroll sideways, it wraps.
 * D17: a poster's name joins its facts with the locale's list separator,
 * not a hard-coded middle dot.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { Person } from '@/api/types';

import { CastRow } from '../components/detail/CastRow';
import { PosterCard, posterCardLabel } from '../components/PosterCard';
import { PosterRail } from '../components/PosterRail';
import { i18n, installDomStubs, QueryWrapper } from './harness';

beforeAll(installDomStubs);
afterEach(cleanup);

describe('the cast of a title', () => {
  const people = (n: number, more: (i: number) => Partial<Person> = () => ({})): Person[] => Array.from({ length: n }, (_, i) => ({ name: `Person ${i + 1}`, ...more(i) }));
  const cast = (list: Person[], links?: boolean) =>
    render(
      <MemoryRouter>
        <CastRow cast={list} sourceId="src1" {...(links === undefined ? {} : { links })} />
      </MemoryRouter>,
    );
  const names = () => within(screen.getByRole('region', { name: 'Cast' })).getAllByRole('listitem').map((li) => li.textContent);

  it('links the people TMDB knows to their pages, and nobody while TMDB is off', () => {
    cast(people(2, (i) => (i === 0 ? { id: 7, role: 'Louise' } : {})));
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/s/src1/actor/7']);
    expect(screen.getByRole('link').textContent).toContain('Person 1Louise');
    cleanup();
    cast(people(2, (i) => ({ id: i + 1 })), false);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('is names alone where the provider sends no pictures, not a row of initials', () => {
    cast(people(2), false);
    expect(names()).toEqual(['Person 1', 'Person 2']);
    cleanup();
    // One picture among them, and the others have their initials beside it.
    cast(people(2, (i) => (i === 0 ? { profileUrl: 'http://img.test/p1.jpg' } : {})));
    expect(names()).toEqual(['Person 1', 'P2Person 2']);
  });

  it('shows the first eight, and up to 24 on a press', () => {
    cast(people(30));
    expect(names()).toHaveLength(8);
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(names()).toHaveLength(24);
    fireEvent.click(screen.getByRole('button', { name: 'Show less' }));
    expect(names()).toHaveLength(8);
    cleanup();
    cast(people(8));
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('B4-vod-D16: horizontally scrolling VOD rows are keyboard reachable', () => {
  it('a loading poster rail (skeletons only, nothing to focus) clips instead of scrolling', () => {
    const { rerender } = render(<MemoryRouter><PosterRail title="Movies" items={[]} render={() => null} loading /></MemoryRouter>, { wrapper: QueryWrapper });
    const loadingRow = screen.getByRole('list');
    expect(loadingRow.className).toContain('overflow-x-hidden');
    expect(loadingRow.className).not.toContain('overflow-x-auto');
    rerender(
      <MemoryRouter>
        <PosterRail title="Movies" items={['a']} render={() => <a href="/a">A</a>} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('list').className).toContain('overflow-x-auto');
  });
});

describe('B4-vod-D17: a poster is named with the locale list separator', () => {
  it('joins its language and what else is known of it, no middle dot', () => {
    render(<MemoryRouter><PosterCard title="Arrival" href="/a" year={2016} meta="Movie" language={{ code: 'EN', tag: 'en' }} /></MemoryRouter>);
    const lang = new Intl.DisplayNames([i18n.language], { type: 'language' }).of('en')!;
    expect(screen.getByRole('link').getAttribute('aria-label')).toBe(`Arrival (2016), Movie, ${lang}`);
  });

  it.each([['en', ', '], ['ar', '، '], ['ja', '、']])('in %s', (language, separator) => {
    expect(posterCardLabel({ title: 'Arrival', year: 2016, meta: 'Movie', watchedLabel: 'Watched', ratedLabel: String, language })).toBe(['Arrival (2016)', 'Movie', 'Watched'].join(separator));
  });
});
