/** A panel under one of Live's tools: the room it asks the page for, and which way it opens. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ToolPanel } from '../components/ToolPanel';
import { i18n, installDomStubs } from './harness';

vi.mock('@/api/transport', async () => (await import('./core')).transport);
vi.mock('@/api/events', async () => (await import('./core')).events);

/** Where the button's top edge is in a window 768 px high; it is 40 px high itself. */
let top = 0;
const makeRoom = vi.fn(() => {
  top = 60;
  return false;
});
function Tools() {
  const button = useRef<HTMLButtonElement>(null);
  return (
    <I18nextProvider i18n={i18n}>
      <button type="button" ref={button} data-anchor="">
        Groups
      </button>
      <ToolPanel open onClose={() => undefined} anchor={button} title="Groups" width={300} room={480} makeRoom={makeRoom} testId="panel">
        <button type="button">Sport</button>
      </ToolPanel>
    </I18nextProvider>
  );
}
const place = () => {
  const { top: from, bottom, maxHeight } = screen.getByTestId('panel').style;
  return { from, bottom, maxHeight };
};

beforeAll(installDomStubs);
beforeEach(() => {
  makeRoom.mockClear();
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const y = this.hasAttribute('data-anchor') ? top : 0;
    return { x: 400, y, top: y, bottom: y + 40, left: 400, right: 500, width: 100, height: 40, toJSON: () => ({}) };
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the panel under a tool', () => {
  it('hangs under its button, and leaves the page where it is when there is room', () => {
    top = 100;
    render(<Tools />);
    expect(makeRoom).not.toHaveBeenCalled();
    expect(place()).toEqual({ from: '148px', bottom: '', maxHeight: `${768 - 140 - 16}px` });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Sport' }));
  });

  it('has the page make room first where there is too little, and is placed after that', () => {
    top = 500;
    render(<Tools />);
    expect(makeRoom).toHaveBeenCalledTimes(1);
    expect(place().from).toBe('108px');
  });

  it('opens upward where the page has none to give', () => {
    top = 600;
    makeRoom.mockImplementationOnce(() => false);
    render(<Tools />);
    expect(place()).toEqual({ from: '', bottom: `${768 - 600 + 8}px`, maxHeight: `${600 - 16}px` });
  });

  it('hangs under its button all the way while the page brings it up, instead of opening over the page first', () => {
    top = 500;
    makeRoom.mockImplementationOnce(() => true);
    render(<Tools />);
    expect(place()).toMatchObject({ from: '548px', bottom: '' });
    top = 300;
    fireEvent.scroll(document.body);
    expect(place()).toMatchObject({ from: '348px', bottom: '' });
    top = 60;
    fireEvent.scroll(document.body);
    fireEvent(document.body, new Event('scrollend'));
    expect(place()).toEqual({ from: '108px', bottom: '', maxHeight: `${768 - 100 - 16}px` });
  });

  it('opens upward after all when the button never got there', () => {
    vi.useFakeTimers();
    try {
      top = 600;
      makeRoom.mockImplementationOnce(() => true);
      render(<Tools />);
      expect(place()).toMatchObject({ from: '648px', bottom: '' });
      act(() => void vi.advanceTimersByTime(1000));
      expect(place()).toEqual({ from: '', bottom: `${768 - 600 + 8}px`, maxHeight: `${600 - 16}px` });
    } finally {
      vi.useRealTimers();
    }
  });
});
