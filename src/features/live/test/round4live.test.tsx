/**
 * Review round 4, Live: the provider's country tag drawn after the name, quiet, with the cleaned name
 * for assistive tech.
 */

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { ChannelName } from '../components/ChannelLogo';
import { installDomStubs } from './harness';

beforeAll(installDomStubs);
afterEach(cleanup);

describe('the country tag after the name (review round 4)', () => {
  it('names "US| ESPN HD" "ESPN HD (US)" for a screen reader, once (w-a11y-03)', () => {
    render(
      <button type="button">
        <ChannelName name="US| ESPN HD" />
      </button>,
    );
    const button = screen.getByRole('button');
    expect(screen.getByRole('button', { name: 'ESPN HD (US)' })).toBe(button);
  });

  it('drops the tag first, whole, so an ellipsis only shows when the name itself is cut', () => {
    render(<ChannelName name="US| MLB Network HD" className="truncate" />);
    const tag = screen.getByTestId('channel-name-tag');
    const name = tag.previousElementSibling as HTMLElement;
    // The name holds its own width up to the whole line; inside it the station gives way and the
    // feed's quality words ("HD") stay whole.
    expect(name.className.split(' ')).toEqual(expect.arrayContaining(['shrink-0', 'max-w-full']));
    expect((name.firstChild as HTMLElement).className.split(' ')).toEqual(expect.arrayContaining(['min-w-0', 'truncate']));
    expect(name.firstChild?.textContent).toBe('MLB Network');
    expect((name.lastChild as HTMLElement).textContent).toBe(' HD');
    expect((name.lastChild as HTMLElement).className).toContain('shrink-0');
    // A tag without room wraps to a second line that the one-line box hides; it never gets an ellipsis.
    expect(tag.parentElement!.className.split(' ')).toEqual(expect.arrayContaining(['flex', 'flex-wrap', 'h-[1lh]', 'overflow-hidden']));
    expect(tag.className).toContain('whitespace-nowrap');
    expect(tag.className).not.toMatch(/\btruncate\b|text-ellipsis/);
  });

  it('moves only a place code: event and content prefixes and names with a pipe stay as written', () => {
    for (const n of ['NBA: Lakers vs Celtics', 'PPV: UFC 300', 'Sky Sports | Main Event', 'beIN SPORTS 1 | HD', 'ESPN HD | Backup']) {
      render(<ChannelName name={n} testId="n" />);
      // As drawn ("HD" may stand apart as the feed's quality, with the screen readers' copy beside it).
      const el = screen.getByTestId('n');
      expect((el.querySelector('[aria-hidden]') ?? el).textContent).toBe(n);
      expect(screen.queryByTestId('channel-name-tag')).toBeNull();
      cleanup();
    }
  });

  it('takes a tone for the tag where the theme tone does not apply', () => {
    render(<ChannelName name="UK| BBC One" tagClassName="text-on-glass-muted" />);
    const tag = screen.getByTestId('channel-name-tag');
    expect(tag.className).toContain('text-on-glass-muted');
    expect(tag.className).not.toContain('text-fg-subtle');
  });
});
