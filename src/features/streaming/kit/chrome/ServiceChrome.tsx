import './chrome.css';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from 'react';

import { useShellStore } from '@/shell/store';
import { SHELL_BOTTOM_INSET } from '@/shell/TabBar';
import { useOptionalServiceTheme } from '../loader/context';
import { BottomBar as KitBottomBar } from './BottomBar';
import { ChromeScrollContext, SCROLLED_AFTER_PX, type ChromeScroll } from './scroll';
import { TopBar as KitTopBar, flag } from './TopBar';
import type { BottomBarProps, ChromeProps, TopBarPage, TopBarProps } from './types';

/**
 * The room a page scroller keeps for its scrollbar inside `host`, which carries the app's scrollbar
 * styles: measured on a box with the same `scrollbar-gutter: stable` the scrollers use, so it is 0
 * exactly where they reserve nothing (overlay scrollbars on phones and macOS).
 */
export function scrollbarWidth(host: HTMLElement): number {
  const probe = host.ownerDocument.createElement('div');
  probe.style.cssText = 'position:absolute;top:0;width:100px;height:50px;overflow-y:auto;scrollbar-gutter:stable;visibility:hidden;pointer-events:none';
  host.appendChild(probe);
  const width = Math.max(0, probe.offsetWidth - probe.clientWidth);
  probe.remove();
  return width;
}

/** True when `el` scrolls up and down (a row that pages sideways does not). */
function scrollsVertically(el: Element): boolean {
  return el.scrollHeight - el.clientHeight > 1;
}

/**
 * Top bar, the page area and, on phones, the bottom bar, drawn with the current look.
 * It reads the shell header: when the page on show set `back`, the top bar shows a Back button
 * beside the page's `title`; `header.actions` render at the end of the top bar.
 * The page area is `relative min-h-0 flex-1`; pages scroll inside it.
 */
export function ServiceChrome({ service, nav, search, exit, labels, phone, children }: ChromeProps): ReactElement {
  const theme = useOptionalServiceTheme();
  const overlay = (theme?.layout.topBar ?? 'solid') === 'overlay';
  const navAlign = theme?.layout.navAlign ?? 'start';
  const TopBar = theme?.components?.TopBar ?? KitTopBar;
  const BottomBar = theme?.components?.BottomBar ?? KitBottomBar;

  const header = useShellStore((s) => s.header);
  const backLabel = labels.back;
  const page = useMemo<TopBarPage | null>(() => {
    if (!header) return null;
    return {
      title: header.title,
      ...(header.back ? { back: { onClick: header.back.onClick, label: header.back.label ?? backLabel } } : {}),
      ...(header.actions ? { actions: header.actions } : {}),
    };
  }, [header, backLabel]);

  const [scrolled, setScrolled] = useState(false);
  const lastScroller = useRef<Element | null>(null);
  const pageRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);

  const report = useCallback((top: number) => setScrolled(top > SCROLLED_AFTER_PX), []);
  const scroll = useMemo<ChromeScroll>(() => ({ scrolled, report }), [scrolled, report]);

  // Scroll does not bubble, but it can be caught on the way down: one listener sees every scroller
  // a page owns, so pages need no wiring for the bar to fill.
  useEffect(() => {
    const area = pageRef.current;
    if (!area) return;
    const onScroll = (e: Event) => {
      const el = e.target;
      if (!(el instanceof Element) || !scrollsVertically(el)) return;
      lastScroller.current = el;
      setScrolled(el.scrollTop > SCROLLED_AFTER_PX);
    };
    area.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => area.removeEventListener('scroll', onScroll, { capture: true });
  }, []);

  // A new page arrives with a new header: read the scroller again rather than keep the old page's state.
  useEffect(() => {
    const el = lastScroller.current;
    setScrolled(!!el && el.isConnected && el.scrollTop > SCROLLED_AFTER_PX);
  }, [header]);

  // Pages under an overlay bar pad their first content by its height (--svc-top-bar-offset).
  useLayoutEffect(() => {
    const bar = barRef.current;
    const root = rootRef.current;
    if (!bar || !root) return;
    const write = () => root.style.setProperty('--svc-top-bar-height', `${bar.offsetHeight}px`);
    write();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(write);
    ro.observe(bar);
    return () => ro.disconnect();
  }, [phone]);

  // The width a page scroller's scrollbar takes (--svc-scrollbar), so parts outside the scroller
  // (the top bar, a grid's heading) end on the same line as the parts inside it.
  useLayoutEffect(() => {
    const area = pageRef.current;
    const root = rootRef.current;
    if (!area || !root) return;
    root.style.setProperty('--svc-scrollbar', `${scrollbarWidth(area)}px`);
  }, [phone]);

  const topBarProps: TopBarProps = { service, nav, search, exit, labels, phone, page, scrolled, overlay, navAlign };
  const bottomBarProps: BottomBarProps = { service, nav, search, labels: { navigation: labels.navigation, search: labels.search } };
  const style = { '--svc-bottom-bar-height': phone ? SHELL_BOTTOM_INSET : '0px' } as CSSProperties;

  return (
    <div
      ref={rootRef}
      data-svc="chrome"
      data-service-chrome={service}
      data-top-bar={overlay ? 'overlay' : 'solid'}
      data-scrolled={flag(scrolled)}
      data-phone={flag(phone)}
      style={style}
    >
      <div ref={barRef} data-svc="top-bar-slot">
        <TopBar {...topBarProps} />
      </div>
      <ChromeScrollContext.Provider value={scroll}>
        <div ref={pageRef} data-svc="page" className="relative min-h-0 flex-1">
          {children}
        </div>
      </ChromeScrollContext.Provider>
      {phone && (
        <div data-svc="bottom-bar-slot">
          <BottomBar {...bottomBarProps} />
        </div>
      )}
    </div>
  );
}
