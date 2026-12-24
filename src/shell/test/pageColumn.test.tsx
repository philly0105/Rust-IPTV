import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';

import '@/i18n';
import { Page, PAGE_COLUMN } from '@/ui';

import { PageHead } from '../PageHead';
import { useShellStore } from '../store';

afterEach(() => {
  cleanup();
  useShellStore.setState({ header: null, headerOwner: null });
});

const box = (el: HTMLElement) => PAGE_COLUMN.split(' ').every((c) => el.classList.contains(c));

describe('a page that is a centred column', () => {
  it('keeps its head in the same column, and any other page keeps the window-wide head', () => {
    useShellStore.setState({ header: { title: 'Settings', column: true } });
    const { rerender } = render(
      <MemoryRouter initialEntries={['/settings/general']}>
        <PageHead phone={false} />
        <Page width="column" data-testid="page" />
      </MemoryRouter>,
    );
    expect(box(screen.getByTestId('page'))).toBe(true);
    expect(box(screen.getByTestId('page-head'))).toBe(true);

    useShellStore.setState({ header: { title: 'Watch stats' } });
    rerender(
      <MemoryRouter initialEntries={['/settings/general']}>
        <PageHead phone={false} />
        <Page width="default" data-testid="page" />
      </MemoryRouter>,
    );
    expect(box(screen.getByTestId('page-head'))).toBe(false);
  });
});
