/**
 * A Home row's "See all" is the kit's link (SEE_ALL_LINK), with or without a quiet line beside the
 * heading (My List's "6 titles"): on a phone each is a target a finger can hit. One of them had the look
 * but not the invisible touch band, so one row's See all was 44 px high and the next 19.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import '@/i18n';

import { installDomStubs } from '../../test/harness';
import { DashboardRail } from '../DashboardRail';

beforeAll(installDomStubs);
afterEach(cleanup);

function rail(id: string, meta?: string) {
  return (
    <DashboardRail<string>
      id={id}
      title={`Rail ${id}`}
      items={['a', 'b']}
      getKey={(s) => s}
      cardWidth={168}
      skeletonAspect={2 / 3}
      seeAll={{ to: `/${id}` }}
      meta={meta ? <span>{meta}</span> : undefined}
      renderCard={(s, p) => (
        <a href={`#${s}`} {...p}>
          {s}
        </a>
      )}
    />
  );
}

/** How high a finger's target is, in px on the 15 px root: the link's own height and the band above and below it. */
function touchHeight(link: HTMLElement): number {
  const own = /(?:^| )h-(\d+(?:\.\d+)?)(?: |$)/.exec(link.className);
  const band = /pointer-coarse:after:-inset-y-\[calc\((\d+(?:\.\d+)?)rem\/15\)\]/.exec(link.className);
  expect(link.className).toMatch(/(?:^| )relative(?: |$)/);
  expect(link.className).toContain('pointer-coarse:after:absolute');
  return Number(own?.[1] ?? 0) * 0.25 * 15 + 2 * Number(band?.[1] ?? 0);
}

describe('a row’s See all link', () => {
  it('is 44 px high to a finger with and without a line beside the heading', () => {
    render(
      <MemoryRouter>
        {rail('plain')}
        {rail('with-meta', '6 titles')}
      </MemoryRouter>,
    );
    for (const id of ['plain', 'with-meta']) {
      const seeAll = within(screen.getByRole('region', { name: `Rail ${id}` })).getByRole('link', { name: 'See all' });
      expect(seeAll.getAttribute('href')).toBe(`/${id}`);
      expect(Math.round(touchHeight(seeAll)), id).toBeGreaterThanOrEqual(44);
      expect(seeAll.className).toMatch(/(^| )active:bg-/);
      // The heading gives way in a narrow window, not the link.
      expect(seeAll.className).toContain('shrink-0');
    }
    expect(within(screen.getByRole('region', { name: 'Rail with-meta' })).getByText('6 titles')).toBeTruthy();
  });
});
