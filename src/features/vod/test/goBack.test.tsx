import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';

import { useGoBack } from '../hooks/useBackKey';

afterEach(cleanup);

function Page({ name }: { name: string }) {
  const back = useGoBack('/home');
  return (
    <button type="button" onClick={back}>
      {name}
    </button>
  );
}

/** The app opened in a browser at `path`: a history of its own, numbered from 0. */
function openAt(path: string) {
  window.history.replaceState(null, '', path);
  const router = createBrowserRouter([
    { path: '/home', element: <Page name="Home" /> },
    { path: '/settings', element: <Page name="Settings" /> },
    { path: '/settings/look', element: <Page name="Look" /> },
  ]);
  render(<RouterProvider router={router} />);
  return router;
}

describe('Back on a page', () => {
  it('goes to its fallback when the app was opened there, also after the page replaced its own entry', async () => {
    const router = openAt('/settings');
    await act(() => router.navigate('/settings/look', { replace: true }));
    act(() => screen.getByRole('button', { name: 'Look' }).click());
    await waitFor(() => expect(router.state.location.pathname).toBe('/home'));
    router.dispose();
  });

  it('goes back in history when there is an earlier page', async () => {
    const router = openAt('/settings');
    await act(() => router.navigate('/settings/look'));
    act(() => screen.getByRole('button', { name: 'Look' }).click());
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings'));
    router.dispose();
  });
});
