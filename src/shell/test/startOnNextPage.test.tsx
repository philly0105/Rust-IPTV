/** A press that opens a page and plays something there: the start waits for the page (useStartOnNextPage). */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate, useParams } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useStartOnNextPage } from '../useStartOnNextPage';

let log: string[];

/** A stream the page holds while it is there. */
function Stream() {
  useEffect(() => () => void log.push('stream closed'), []);
  return null;
}

/** Follows the page as the player does, which closes its full window for a new one. */
function Follower() {
  const { pathname } = useLocation();
  useEffect(() => void log.push(`at ${pathname}`), [pathname]);
  return null;
}

function Page({ to }: { to: string }) {
  const navigate = useNavigate();
  const startThere = useStartOnNextPage();
  const { id } = useParams();
  return (
    <>
      <Stream key={id} />
      <button
        type="button"
        onClick={() => {
          startThere(() => log.push('started'));
          void navigate(to);
        }}
      >
        Watch there
      </button>
      <button type="button" onClick={() => log.push('pressed again')}>
        Next to it
      </button>
    </>
  );
}

function open(at: string, to: string) {
  render(
    <MemoryRouter initialEntries={[at]}>
      <Follower />
      <Routes>
        <Route path="/wall" element={<Page to={to} />} />
        <Route path="/title/:id" element={<Page to={to} />} />
        <Route path="*" element={<button type="button" onClick={() => log.push('the new page was pressed')}>New page</button>} />
      </Routes>
    </MemoryRouter>,
  );
  log.length = 0;
}

beforeEach(() => {
  vi.useFakeTimers();
  log = [];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('a start for the page that comes next', () => {
  it('waits until this page is gone, its streams are closed and the player has followed', () => {
    open('/wall', '/live');
    fireEvent.click(screen.getByText('Watch there'));
    expect(log).toEqual(['stream closed', 'at /live']);
    act(() => void vi.runAllTimers());
    expect(log).toEqual(['stream closed', 'at /live', 'started']);
  });

  it('so it does where the same page goes on with another title, and starts once', () => {
    open('/title/1', '/title/2');
    fireEvent.click(screen.getByText('Watch there'));
    act(() => void vi.runAllTimers());
    expect(log).toEqual(['stream closed', 'at /title/2', 'started']);
    cleanup();
    act(() => void vi.runAllTimers());
    expect(log.filter((l) => l === 'started')).toHaveLength(1);
  });

  it('the second click of a double click does not press what came up under it', () => {
    open('/wall', '/live');
    fireEvent.click(screen.getByText('Watch there'), { detail: 1 });
    fireEvent.click(screen.getByText('New page'), { detail: 2 });
    act(() => void vi.runAllTimers());
    fireEvent.click(screen.getByText('New page'), { detail: 1 });
    expect(log).toEqual(['stream closed', 'at /live', 'started', 'the new page was pressed']);
  });
});
