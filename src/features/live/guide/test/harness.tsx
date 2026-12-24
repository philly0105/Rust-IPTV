/**
 * Test harness for the guide's Run 2 C5 UI: an i18n instance with the live,
 * guide and common namespaces (the kit's own strings come from common) plus
 * the channel row menu's (channels, lists, multiview, parental), a
 * render helper with a fresh query client and a router whose location and
 * navigate are exposed, and an RPC double shared by the test files.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import i18next from 'i18next';
import type { ReactNode } from 'react';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { MemoryRouter, Route, Routes, useLocation, useNavigate, type Location, type NavigateFunction } from 'react-router';

import type { EpgProgram, GuideSearchHit, ItemRef, RecordingRule } from '@/api/types';
import channels from '@/i18n/en/channels.json';
import common from '@/i18n/en/common.json';
import guide from '@/i18n/en/guide.json';
import lists from '@/i18n/en/lists.json';
import live from '@/i18n/en/live.json';
import multiview from '@/i18n/en/multiview.json';
import parental from '@/i18n/en/parental.json';
import shell from '@/i18n/en/shell.json';
import sports from '@/i18n/en/sports.json';
import vod from '@/i18n/en/vod.json';

import { GRID_SLOT_MIN, guideStep } from '../layout';
import { GUIDE_ZOOM_DEFAULT, GUIDE_ZOOM_SLOT_PX } from '../zoom';

export { installDomStubs, makeChannel, program, settings } from '../../test/harness';

/** Px per minute at the zoom the guide opens with (the interface scale is 1 in tests). */
export const PX_PER_MIN = GUIDE_ZOOM_SLOT_PX[GUIDE_ZOOM_DEFAULT]! / GRID_SLOT_MIN;
/** How far Earlier and Later go on a page without a width, as jsdom's is. */
export const STEP = guideStep(0);
/** The grid's own cells and rows: what is chosen in it is named at the top of the page too. */
export const findGrid = async () => within(await screen.findByRole('grid'));

// The Live tests' own i18n has no guide or common words, only their keys: names match either.
/** Moves the view by `ms` with the Earlier and Later buttons. */
export function moveBy(ms: number): void {
  const button = screen.getByRole('button', { name: ms < 0 ? /^earlier$/i : /^later$/i });
  for (let moved = 0; moved < Math.abs(ms); moved += STEP) fireEvent.click(button);
}

/** Picks an entry of the tools' "…" menu. */
export async function pickMore(name: string): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: /^more ?actions$/i }));
  fireEvent.click(await screen.findByRole('menuitem', { name }));
}

/** Opens a programme's details from its cell's menu: a first press only chooses it, a second one plays what is on. */
export async function openDetails(cell: HTMLElement): Promise<HTMLElement> {
  fireEvent.contextMenu(cell);
  fireEvent.click(await screen.findByRole('menuitem', { name: /^details$/i }));
  return screen.findByRole('dialog');
}

export const i18n = i18next.createInstance();
void i18n.use(initReactI18next).init({
  lng: 'en',
  fallbackLng: 'en',
  // The channel row menu (C2) also speaks channels, lists, multiview and parental.
  ns: ['live', 'guide', 'common', 'channels', 'lists', 'multiview', 'parental', 'shell', 'sports', 'vod'],
  defaultNS: 'live',
  resources: { en: { live, guide, common, channels, lists, multiview, parental, shell, sports, vod } },
  interpolation: { escapeValue: false },
});

export interface RpcCall {
  cmd: string;
  args: unknown;
}

/** Handlers by command; an unmocked command rejects so a test sees it. */
export function createRpcMock() {
  const handlers: Record<string, (args: unknown) => unknown> = {};
  const calls: RpcCall[] = [];
  const call = async (cmd: string, args?: unknown) => {
    calls.push({ cmd, args });
    const h = handlers[cmd];
    if (!h) throw new Error(`unmocked rpc ${cmd}`);
    return h(args);
  };
  const reset = () => {
    for (const k of Object.keys(handlers)) delete handlers[k];
    calls.length = 0;
  };
  const of = (cmd: string) => calls.filter((c) => c.cmd === cmd).map((c) => c.args);
  return { handlers, calls, call, reset, of };
}

/** The router's current location and navigate, updated on every render. */
export const router: { location?: Location; navigate?: NavigateFunction } = {};
function RouterSpy() {
  router.location = useLocation();
  router.navigate = useNavigate();
  return null;
}

export function newClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
}

/** Renders `routes` at `path` (or `ui` at `/`), with the guide's providers. */
export function renderGuide(
  target: { path: string; routes: { path: string; element: ReactNode }[] } | ReactNode,
  client: QueryClient = newClient(),
) {
  const { path, routes } =
    target && typeof target === 'object' && 'routes' in target
      ? target
      : { path: '/', routes: [{ path: '/', element: target as ReactNode }] };
  const utils = render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={[path]}>
          <RouterSpy />
          <Routes>
            {routes.map((r) => (
              <Route key={r.path} path={r.path} element={r.element} />
            ))}
          </Routes>
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  );
  return { ...utils, client };
}

export const LIVE_REF = (itemId: string, sourceId = 'src1'): ItemRef => ({ sourceId, contentType: 'live', itemId });

export function hit(title: string, start: number, end: number, over: Partial<GuideSearchHit> = {}): GuideSearchHit {
  const program: EpgProgram = { channelId: 'ch', title, start: new Date(start).toISOString(), end: new Date(end).toISOString() };
  return { ref: LIVE_REF('c1'), channelName: 'Channel 1', channelNumber: 2, categoryId: 'g1', program, ...over };
}

export function rule(over: Partial<RecordingRule> = {}): RecordingRule {
  return {
    id: 'rule1',
    ref: LIVE_REF('c1'),
    channelName: 'Channel 1',
    title: 'Evening News',
    enabled: true,
    createdAt: '2026-10-01T10:00:00Z',
    upcoming: 3,
    nextStart: new Date(Date.now() + 3_600_000).toISOString(),
    ...over,
  };
}
