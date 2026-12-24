/**
 * The box for whatever the provider sent: what it says, what it asks for, where a paste or a file
 * may land, and that nothing of it leaves the page except the source that is added.
 */
import { act, cleanup, createEvent, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { eagerRoutes, installDomStubs, makeSource, renderAt, rpcMock, settings } from './harness';

vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  isDesktop: false,
}));
vi.mock('@/api/events', () => ({
  onAppEvent: () => () => undefined,
  onAnyAppEvent: () => () => undefined,
  onConnectionState: () => () => undefined,
}));

const sourcesRoutes = await eagerRoutes((await import('../routes')).sourcesRoutes);

const LOGIN = 'Welcome!\nServer: http://line.example.com:8080\nUsername: amber77\nPassword: s3cret-pw';
const LIST = '#EXTM3U\n#EXTINF:-1,One\nhttp://a.example.com/1.ts\n#EXTINF:-1,Two\nhttp://a.example.com/2.ts\n';

const added = (args: unknown) => makeSource('new', { ...(args as object), lastRefreshAt: new Date().toISOString() });

beforeAll(installDomStubs);
beforeEach(() => {
  rpcMock.reset();
  localStorage.clear();
  sessionStorage.clear();
  rpcMock.handlers['settings.get'] = () => settings();
  rpcMock.handlers['sources.list'] = () => [makeSource('old', { name: 'Old' })];
  rpcMock.handlers['sources.add'] = added;
});
afterEach(cleanup);

async function open() {
  const view = renderAt([...sourcesRoutes, { path: '*', element: <p>elsewhere</p> }], '/sources');
  await screen.findAllByTestId('source-card');
  return view;
}
const box = () => screen.getByTestId('add-box');
const field = () => within(box()).getByRole<HTMLTextAreaElement>('textbox', { name: 'What your provider sent you' });
const submit = () => within(box()).getByRole<HTMLButtonElement>('button', { name: 'Add source' });
/** What was recognised, without the marks that keep a login and an address in their own direction. */
const found = () => screen.getByTestId('paste-found').textContent!.replace(/[\u2068\u2069]/g, '');
const put = (text: string) => fireEvent.change(field(), { target: { value: text } });
const file = (text: string, name = 'tv.m3u') => {
  const f = new File([text], name);
  f.text ??= () => Promise.resolve(text);
  return f;
};

describe('what the box says', () => {
  it('names the login it recognised, whose it is and where, but never the password', async () => {
    await open();
    expect(submit().disabled).toBe(true);
    put(LOGIN);
    expect(found()).toBe('Xtream Codes account·, amber77 at line.example.com:8080');
    expect(screen.getByTestId('paste-found').getAttribute('role')).toBe('status');
    expect(submit().disabled).toBe(false);
    // An optional name, suggested from the address.
    expect(within(box()).getByLabelText<HTMLInputElement>(/^Name/).placeholder).toBe('line.example.com');
    // Only the text itself still has it.
    expect(box().textContent!.split('s3cret-pw')).toHaveLength(2);
    expect(field().textContent).toContain('s3cret-pw');
  });

  it('asks only for what is missing, and is ready once it is there', async () => {
    await open();
    put('Server: http://line.example.com:8080\nUsername: amber77');
    expect(screen.getByTestId('paste-found').textContent).toContain('Fill in what is missing.');
    expect(within(box()).queryByLabelText(/^Username/)).toBeNull();
    expect(submit().disabled).toBe(true);
    fireEvent.change(within(box()).getByLabelText(/^Password/, { selector: 'input' }), { target: { value: 'pw' } });
    expect(submit().disabled).toBe(false);
    fireEvent.click(submit());
    await waitFor(() => expect(rpcMock.callsOf('sources.add')).toHaveLength(1));
    expect(rpcMock.callsOf('sources.add')[0]).toMatchObject({ kind: 'xtream', xtream: { serverUrl: 'http://line.example.com:8080', username: 'amber77', password: 'pw' } });
  });

  it('checks a MAC typed by hand when its field is left', async () => {
    await open();
    put('http://portal.example.com/c/');
    const mac = within(box()).getByLabelText<HTMLInputElement>(/^MAC address/);
    fireEvent.change(mac, { target: { value: '001A79' } });
    expect(mac.getAttribute('aria-invalid')).toBeNull();
    fireEvent.blur(mac);
    expect(mac.getAttribute('aria-invalid')).toBe('true');
    expect(submit().disabled).toBe(true);
    fireEvent.change(mac, { target: { value: '001A79AABBCC' } });
    expect(mac.value).toBe('00:1A:79:AA:BB:CC');
    expect(mac.getAttribute('aria-invalid')).toBeNull();
    expect(submit().disabled).toBe(false);
  });

  it('waits for typing to rest before it says that it found nothing', async () => {
    await open();
    vi.useFakeTimers();
    try {
      put('h');
      put('he');
      put('hel');
      expect(screen.getByTestId('paste-found').textContent).toBe('');
      act(() => void vi.advanceTimersByTime(450));
      expect(screen.getByTestId('paste-found').textContent).toContain('There is no link or login in this text.');
    } finally {
      vi.useRealTimers();
    }
    put('');
    expect(screen.getByTestId('paste-found').textContent).toBe('');
  });
});

describe('adding from the box', () => {
  it('goes straight to the import, then empties the box and leaves no trace of the login', async () => {
    let finish!: () => void;
    rpcMock.handlers['sources.add'] = (args) => new Promise((resolve) => (finish = () => resolve(added(args))));
    const { router } = await open();
    put(LOGIN);
    // Enter adds; the form's own button would do the same.
    fireEvent.keyDown(field(), { key: 'Enter' });
    const progress = await screen.findByTestId('add-source-progress');
    await waitFor(() => expect(rpcMock.callsOf('sources.add')).toHaveLength(1));
    // No form behind it to look at, and the progress has the focus.
    expect(within(screen.getByRole('dialog')).queryByRole('tab')).toBeNull();
    expect(progress.textContent).toContain('line.example.com');
    expect(document.activeElement).toBe(progress);
    expect(router.state.location.search).toBe('');
    finish();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(field().value).toBe('');
    expect(rpcMock.callsOf('sources.add')).toHaveLength(1);
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('s3cret-pw');
    // The login went into the one call that adds the source, and nowhere else.
    expect(rpcMock.calls.filter((c) => c.cmd !== 'sources.add' && JSON.stringify(c.args ?? null).includes('s3cret-pw'))).toEqual([]);
  });

  it('shows the filled-in form when the provider refuses, and keeps the text', async () => {
    rpcMock.handlers['sources.add'] = () => {
      throw Object.assign(new Error('HTTP 401 Unauthorized'), { code: 'auth' });
    };
    await open();
    put(LOGIN);
    fireEvent.click(submit());
    expect(await screen.findByTestId('add-source-error')).toBeTruthy();
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText<HTMLInputElement>(/^Server URL/).value).toBe('http://line.example.com:8080');
    expect(within(dialog).getByLabelText<HTMLInputElement>(/^Username/).value).toBe('amber77');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    // Nothing typed there is lost by closing: the box still holds it.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(field().value).toBe(LOGIN);
  });

  it('Enter is a line break until the source is complete, and always with Shift', async () => {
    await open();
    put('Username: amber77');
    const early = createEvent.keyDown(field(), { key: 'Enter' });
    fireEvent(field(), early);
    expect(early.defaultPrevented).toBe(false);
    put(LOGIN);
    const shifted = createEvent.keyDown(field(), { key: 'Enter', shiftKey: true });
    fireEvent(field(), shifted);
    expect(shifted.defaultPrevented).toBe(false);
    expect(rpcMock.callsOf('sources.add')).toHaveLength(0);
  });

  it('hands what it found to the form for the details by hand', async () => {
    const { router } = await open();
    put('Server: http://line.example.com:8080\nUsername: amber77');
    fireEvent.click(within(box()).getByRole('button', { name: 'Enter the details myself' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('tab', { name: 'Xtream Codes', selected: true })).toBeTruthy();
    expect(within(dialog).getByLabelText<HTMLInputElement>(/^Server URL/).value).toBe('http://line.example.com:8080');
    expect(within(dialog).getByLabelText<HTMLInputElement>(/^Username/).value).toBe('amber77');
    // The address bar never sees any of it.
    expect(router.state.location.search).toBe('');
  });
});

describe('a playlist', () => {
  it('stands in the box as one line, with its channels, and can be taken out again', async () => {
    await open();
    put(LIST);
    const held = screen.getByTestId('paste-held');
    expect(held.textContent).toContain('Pasted playlist');
    expect(held.textContent).toContain('2 channels');
    expect(screen.queryByTestId('paste-text')).toBeNull();
    fireEvent.click(within(held).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(document.activeElement).toBe(field()));
    expect(field().value).toBe('');
  });

  it('is added from a chosen file under its name', async () => {
    await open();
    fireEvent.change(screen.getByTestId('paste-file-input'), { target: { files: [file(LIST, 'sports.m3u')] } });
    expect((await screen.findByTestId('paste-held')).textContent).toContain('sports.m3u');
    fireEvent.click(submit());
    await waitFor(() => expect(rpcMock.callsOf('sources.add')).toHaveLength(1));
    expect(rpcMock.callsOf('sources.add')[0]).toMatchObject({ kind: 'm3u', name: 'sports', m3u: { text: LIST } });
  });

  it('takes a message saved as a text file as text, and refuses a file with neither', async () => {
    await open();
    const input = screen.getByTestId('paste-file-input');
    fireEvent.change(input, { target: { files: [file(LOGIN, 'mail.txt')] } });
    await waitFor(() => expect(field().value).toBe(LOGIN));
    fireEvent.change(input, { target: { files: [file('<html>hello</html>', 'page.html')] } });
    expect((await within(box()).findByRole('alert')).textContent).not.toBe('');
    // What was there stays.
    expect(field().value).toBe(LOGIN);
  });
});

describe('the whole page takes what is meant for the box', () => {
  const paste = (target: Element, text: string) => {
    const e = createEvent.paste(target, { clipboardData: { getData: () => text, files: [] } });
    fireEvent(target, e);
    return e;
  };

  it('a paste with no field in focus', async () => {
    await open();
    expect(paste(document.body, LOGIN).defaultPrevented).toBe(true);
    expect(field().value).toBe(LOGIN);
    expect(document.activeElement).toBe(field());
  });

  it('but not one meant for another field, nor one under a dialog', async () => {
    await open();
    fireEvent.click(screen.getByTestId('source-edit'));
    const dialog = await screen.findByTestId('edit-source-dialog');
    expect(paste(within(dialog).getByLabelText(/^Name/), LOGIN).defaultPrevented).toBe(false);
    paste(dialog, LOGIN);
    expect(field().value).toBe('');
  });

  it('a file dropped anywhere, with a ring around the box on the way', async () => {
    await open();
    const card = screen.getByTestId('source-card');
    const over = { dataTransfer: { types: ['Files'], files: [file(LIST)] } };
    fireEvent.dragOver(card, over);
    expect(field().className).toContain('inset-ring-focus');
    fireEvent.drop(card, over);
    expect(await screen.findByTestId('paste-held')).toBeTruthy();
    // A source dragged to another place in the list is not a file.
    const text = createEvent.dragOver(card, { dataTransfer: { types: ['text/plain'], files: [] } });
    fireEvent(card, text);
    expect(text.defaultPrevented).toBe(false);
  });
});
