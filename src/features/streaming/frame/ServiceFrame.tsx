/**
 * The layout route of a Streaming tab (`/streaming/:serviceId/*`): it hands the window to the
 * service (useTakeover), loads its look, and draws the tab strip, the look's chrome around the page
 * on show, and the entrance animation.
 *
 * While a look loads for the first time the page area is a skeleton on black, never the app's
 * navy: the document already carries the new service, whose colours are not there yet.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, Outlet, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';

import type { ServiceId, Settings, StreamingSettings } from '@/api/types';
import { isServiceId, SERVICE_NAMES } from '@/api/types';
import { NotFoundPage } from '@/routes';
import { useTakeover } from '@/shell';
import { PHONE_QUERY } from '@/shell/navigation';
import { useMediaQuery } from '@/shell/useMediaQuery';
import { useSettingsValue } from '@/shell/useSettings';

import { useVisibleServices } from '../hooks/queries';
import { ServiceChrome, ServiceThemeProvider, useLoadedTheme, type ChromeNavItem } from '../kit';
import { parseStreamingPath, rememberLastService, servicePath, STREAMING_PATH, streamingExitTarget, type ServiceSection } from '../nav';
import { loadStreamingPages } from '../routes';
import { IdentHost } from './IdentHost';
import { FrameSkeleton, readCardShapes, rememberCardShapes } from './FrameSkeleton';
import { useFrameShortcuts } from './shortcuts';
import { serviceTabId, TabStrip } from './TabStrip';

const selectStreaming = (s: Settings): StreamingSettings | undefined => s.streaming;

const NAV_SECTIONS = ['home', 'series', 'movies', 'my-list'] as const satisfies readonly ServiceSection[];

/** Where a tab switch lands: the same section when the other service has it, else its Home. */
export function switchTarget(id: ServiceId, pathname: string): string {
  const at = parseStreamingPath(pathname);
  const section = at?.section;
  return section === 'home' || section === 'series' || section === 'movies' || section === 'my-list' ? servicePath(id, section) : servicePath(id);
}

export function ServiceFrame() {
  const { serviceId } = useParams();
  if (!isServiceId(serviceId)) return <NotFoundPage />;
  return <KnownServiceFrame service={serviceId} />;
}

function KnownServiceFrame({ service }: { service: ServiceId }) {
  const { t } = useTranslation('streaming');
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const phone = useMediaQuery(PHONE_QUERY);
  const streaming = useSettingsValue(selectStreaming).data;
  const visible = useVisibleServices();
  const { theme, ready } = useLoadedTheme(service);
  const panelId = useId();
  const name = SERVICE_NAMES[service];

  useTakeover(service);
  useEffect(() => rememberLastService(service), [service]);
  // The look's card shapes, for the skeleton of the next cold start of this tab.
  const ownLook = ready && theme ? theme : null;
  useEffect(() => {
    if (ownLook) rememberCardShapes(ownLook.id, ownLook.layout);
  }, [ownLook]);
  // The pages come in one chunk: start it with the frame rather than after it.
  useEffect(() => void loadStreamingPages().catch(() => undefined), []);

  // The tabs on the strip: every visible service, and the one on show when it is not among them
  // (opened from a link while hidden in Settings, or losing its groups in an import), so the strip
  // always says where the user is.
  const tabs = useMemo<ServiceId[]>(() => {
    const ids = visible.services.map((s) => s.id);
    return ids.includes(service) ? ids : [...ids, service];
  }, [visible.services, service]);

  const at = parseStreamingPath(pathname);
  const section = at?.section ?? 'home';

  const select = useCallback((id: ServiceId) => navigate(switchTarget(id, pathname)), [navigate, pathname]);
  const exit = useCallback(() => navigate(streamingExitTarget()), [navigate]);

  // Search: typing anywhere in the service opens its search page and keeps the words in the URL
  // (?q=), so Back, a reload and the address bar all agree with the field.
  const query = section === 'search' ? (params.get('q') ?? '') : '';
  const [draft, setDraft] = useState(query);
  const lastQuery = useRef(query);
  if (lastQuery.current !== query) {
    lastQuery.current = query;
    setDraft(query);
  }
  const searchTo = servicePath(service, 'search');
  const runSearch = useCallback(
    (value: string, replace: boolean) => {
      const q = value.trim();
      navigate(q ? `${searchTo}?q=${encodeURIComponent(value)}` : searchTo, { replace });
    },
    [navigate, searchTo],
  );

  const nav = useMemo<ChromeNavItem[]>(
    () =>
      NAV_SECTIONS.map((id) => ({
        id,
        label: t(id === 'home' ? 'sectionHome' : id === 'series' ? 'sectionSeries' : id === 'movies' ? 'sectionMovies' : 'sectionMyList'),
        to: servicePath(service, id),
        current: section === id,
      })),
    [t, service, section],
  );

  const onSearch = section === 'search';
  const search = useMemo(
    () => ({
      value: draft,
      onChange: (value: string) => {
        setDraft(value);
        // From another page the first letter opens the search page; on it each letter replaces the entry.
        if (onSearch || value.trim()) runSearch(value, onSearch);
      },
      onSubmit: (value: string) => runSearch(value, onSearch),
      label: t('searchLabel', { service: name }),
      placeholder: t('searchPlaceholder'),
      current: onSearch,
      to: searchTo,
    }),
    [draft, runSearch, onSearch, t, name, searchTo],
  );

  useFrameShortcuts({ service, tabs, section, select, exit });
  useFocusOnEnter(service);

  // Turned off in Settings: the index says so and leads there.
  if (streaming && !streaming.enabled) return <Navigate to={STREAMING_PATH} replace />;

  const body =
    theme && ready ? (
      <ServiceThemeProvider theme={theme}>
        <ServiceChrome
          service={service}
          nav={nav}
          search={search}
          exit={{ label: t('exit'), onClick: exit }}
          labels={{ navigation: t('sectionsLabel', { service: name }), back: t('back'), search: t('shell:navSearch') }}
          phone={phone}
        >
          <Outlet />
        </ServiceChrome>
      </ServiceThemeProvider>
    ) : (
      <FrameSkeleton label={t('loading', { service: name })} phone={phone} cards={readCardShapes(service)} exit={{ label: t('exit'), onClick: exit }} />
    );

  return (
    <div data-streaming-frame="" data-service-frame={service} className={ready ? 'flex h-full min-h-0 flex-col bg-bg text-fg' : 'flex h-full min-h-0 flex-col bg-[#000000] text-[#f5f5f5]'}>
      <TabStrip services={tabs} active={service} onSelect={select} label={t('tabsLabel')} phone={phone} panelId={panelId} />
      <div id={panelId} role="tabpanel" aria-labelledby={serviceTabId(service)} className="relative flex min-h-0 flex-1 flex-col">
        {body}
      </div>
      <IdentHost theme={ready ? theme : null} enabled={streaming?.ident ?? true} />
    </div>
  );
}

/**
 * Entering the takeover takes the top bar (and the phone's tab bar) away, and with it the link that was
 * pressed: focus lands on the open tab instead of falling to the page's body. A cold start, where
 * nothing had focus, leaves it alone.
 */
function useFocusOnEnter(service: ServiceId): void {
  const serviceRef = useRef(service);
  serviceRef.current = service;
  useEffect(() => {
    const before = document.activeElement;
    const leaving = before?.closest('[data-testid="top-bar"], [data-testid="tab-bar"], [data-testid="more-sheet"], [cmdk-root]') ?? null;
    if (!leaving) return;
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      const lost = !active || active === document.body || active.id === 'main' || !active.isConnected || active.closest('[inert]') !== null || active === before;
      if (lost) document.getElementById(serviceTabId(serviceRef.current))?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, []);
}
