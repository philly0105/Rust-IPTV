/**
 * How a title and the line of facts under it are set over a picture (Billing.tsx): every title in at
 * most three lines, whatever its length or script, and facts that read as a sentence.
 */

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { Billing, billScale, Facts } from '..';

afterEach(cleanup);

describe('billScale', () => {
  it('sets a title smaller the longer it is, in steps', () => {
    expect(billScale('Fathom')).toBe(1);
    expect(billScale('The Long Signal of Spring')).toBe(0.86);
    expect(billScale('Championship Sunday: Harbor against Summit')).toBe(0.7);
    expect(billScale('A very long title that somebody gave to a programme about gardens and what grows in them')).toBe(0.56);
    let last = 1;
    for (let n = 0; n <= 120; n++) {
      const scale = billScale('a'.repeat(n));
      expect(scale).toBeLessThanOrEqual(last);
      last = scale;
    }
  });

  it('counts a Chinese, Japanese or Korean letter as two, and an emoji once', () => {
    expect(billScale('東京物語東京物語')).toBe(billScale('a'.repeat(16)));
    expect(billScale('🚀'.repeat(14))).toBe(1);
  });
});

describe('Billing', () => {
  it('is the page\'s heading, in the title\'s own direction, three lines at most', () => {
    render(<Billing text="The Long Signal" scale={1.2} id="t" />);
    const h1 = screen.getByRole('heading', { level: 1, name: 'The Long Signal' });
    expect(h1.getAttribute('dir')).toBe('auto');
    expect(h1.id).toBe('t');
    expect(h1.className).toContain('line-clamp-3');
    expect(h1.style.getPropertyValue('--bill')).toBe((1.2 * billScale('The Long Signal')).toFixed(3));
  });

  it('another level where the page has its heading already', () => {
    render(
      <>
        <Billing text="A" as="h2" />
        <Billing text="B" as="p" />
      </>,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'A' })).toBeTruthy();
    expect(screen.getByText('B').tagName).toBe('P');
  });

  it.each([
    ['شريط الأخبار', true],
    ['חדשות הערב', true],
    ['समाचार', true],
    ['ข่าวภาคค่ำ', true],
    ['Evening News', false],
    ['Вечерние новости', false],
    ['東京物語', false],
  ])('%s has room for marks above and below its letters: %s', (text, tall) => {
    render(<Billing text={text} />);
    expect(screen.getByRole('heading').hasAttribute('data-tall')).toBe(tall);
  });
});

describe('Facts', () => {
  it('leaves out what is not known, and is not there at all without any', () => {
    const view = render(<Facts items={[2024, '', null, undefined, false, '1h 48m', <b key="r">8.1</b>]} />);
    // The dots are drawn; read aloud there is a comma.
    expect(view.container.textContent).toBe('2024, 1h 48m, 8.1');
    expect(view.container.querySelectorAll('.sr-only')).toHaveLength(2);
    view.rerender(<Facts items={['', null, false]} />);
    expect(view.container.innerHTML).toBe('');
  });

  it('nought is a fact', () => {
    const view = render(<Facts items={[0, 'minutes']} />);
    expect(view.container.textContent).toBe('0, minutes');
  });
});
