/** The three kinds of source as rows, under the box of an empty Sources page. */

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import '@/i18n';

import { SourceKindRows } from '../components/Onboarding';

afterEach(cleanup);

describe('SourceKindRows', () => {
  it('keeps Xtream first and every row named by its kind, what it is and what it needs', () => {
    const onPick = vi.fn();
    render(<SourceKindRows onPick={onPick} />);
    const rows = screen.getAllByRole('button');
    expect(rows.map((b) => b.dataset.testid)).toEqual(['onboard-xtream', 'onboard-m3u', 'onboard-stalker']);
    const xtream = rows[0]!;
    expect(xtream.textContent).toContain('Xtream CodesMost common');
    expect(xtream.textContent).toContain('Live TV, movies and series from an account login.');
    expect(xtream.textContent).toContain('Server, username and password');
    fireEvent.click(xtream);
    expect(onPick).toHaveBeenCalledWith('xtream');
  });

  it('is short on a phone: what the kind is stays for screen readers, what the user needs in view', () => {
    render(<SourceKindRows onPick={() => undefined} />);
    const m3u = screen.getByTestId('onboard-m3u');
    const body = within(m3u).getByText('A link or file listing channels, usually ending in .m3u.');
    expect(body.className).toContain('sr-only');
    expect(body.className).toContain('@2xl:not-sr-only');
    // One line in the row; from the width with room for it, a column of its own.
    const [line, column] = within(m3u).getAllByText('A URL, a file, or the playlist text');
    expect(line!.className).toContain('@2xl:hidden');
    const own = within(m3u).getByText('You need').parentElement!;
    expect(own.contains(column!)).toBe(true);
    expect(own.className).toMatch(/(^| )hidden( |$)/);
    expect(own.className).toContain('@2xl:flex');
  });
});
