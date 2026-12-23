/**
 * The strip of service tabs above a takeover. It is the one part of the Streaming page that looks
 * the same whichever service is on show: true black, quiet grey wordmarks, and the open service
 * filled with its own brand colour, so it reads as a switcher and never as part of a look.
 *
 * Its colours are fixed here rather than taken from the look's tokens for that reason, and the
 * focus ring is re-pointed to white on the strip (the ring stays the focus token).
 *
 * Keyboard: one tab takes Tab (the open one); the arrow keys move along the strip in reading
 * order (mirrored right to left) and open the tab they land on, Home and End jump to the ends.
 *
 * A tab under the pointer or the focus starts loading its look, once per tab, so a press usually
 * finds it ready instead of showing the black skeleton while the look's CSS and fonts arrive.
 */

import { MonitorPlay } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';

import type { ServiceId } from '@/api/types';
import { cn } from '@/ui';

import { preloadServiceTheme, serviceBrand, ServiceWordmark } from '../kit';

export interface TabStripProps {
  /** The tabs in order. */
  services: readonly ServiceId[];
  /** The tab on show. */
  active: ServiceId;
  onSelect(id: ServiceId): void;
  /** The strip's accessible name. */
  label: string;
  /** Narrow window: compact marks. */
  phone?: boolean;
  /** The id of the page area the tabs control. */
  panelId?: string;
}

/** The DOM id of a service's tab, for aria-labelledby on the page area. */
export function serviceTabId(id: ServiceId): string {
  return `streaming-tab-${id}`;
}

interface Edges {
  start: boolean;
  end: boolean;
}

function readDirection(el: Element): 'ltr' | 'rtl' {
  return getComputedStyle(el).direction === 'rtl' ? 'rtl' : 'ltr';
}

/** Which ends of the strip have tabs scrolled out of view. Right to left, scrollLeft runs from 0 down. */
function overflowEdges(el: HTMLElement): Edges {
  const offset = Math.abs(el.scrollLeft);
  const max = el.scrollWidth - el.clientWidth;
  return { start: offset > 1, end: max - offset > 1 };
}

const FADE = 'calc(32rem / 15)';

/** A mask that fades the strip's ends that have more tabs behind them. */
function fadeMask(edges: Edges, dir: 'ltr' | 'rtl'): CSSProperties | undefined {
  if (!edges.start && !edges.end) return undefined;
  const toward = dir === 'rtl' ? 'to left' : 'to right';
  const start = edges.start ? `transparent, #000 ${FADE}` : '#000, #000';
  const end = edges.end ? `#000 calc(100% - ${FADE}), transparent` : '#000, #000';
  const image = `linear-gradient(${toward}, ${start}, ${end})`;
  return { maskImage: image, WebkitMaskImage: image };
}

export function TabStrip({ services, active, onSelect, label, phone = false, panelId }: TabStripProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState<Edges>({ start: false, end: false });
  const [dir, setDir] = useState<'ltr' | 'rtl'>('ltr');
  const preloaded = useRef(new Set<ServiceId>());

  const preload = (id: ServiceId) => {
    if (id === active || preloaded.current.has(id)) return;
    preloaded.current.add(id);
    preloadServiceTheme(id);
  };

  const measure = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const next = overflowEdges(el);
    setEdges((prev) => (prev.start === next.start && prev.end === next.end ? prev : next));
    setDir(readDirection(el));
  }, []);

  useLayoutEffect(() => {
    measure();
    const el = scroller.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const resize = new ResizeObserver(measure);
    resize.observe(el);
    return () => resize.disconnect();
  }, [measure, services.length]);

  // The strip's height, for the chrome to slide it away with the top bar in a short window
  // (--svc-tabs-height on the frame; see chrome.css).
  useLayoutEffect(() => {
    const el = strip.current;
    const frame = el?.closest<HTMLElement>('[data-streaming-frame]');
    if (!el || !frame) return;
    const write = () => frame.style.setProperty('--svc-tabs-height', `${el.offsetHeight}px`);
    write();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(write);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The open tab comes into view: on entering, after a digit or the palette picked one off screen,
  // as the arrows walk along, and when the tabs themselves change (on a cold start the open one is
  // alone until the list arrives and pushes it along). Only the strip scrolls, never the page around it.
  const order = services.join();
  useEffect(() => {
    const el = scroller.current;
    const tab = el?.querySelector<HTMLElement>(`[data-service-tab="${active}"]`);
    if (!el || !tab) return;
    const box = el.getBoundingClientRect();
    const at = tab.getBoundingClientRect();
    const pad = Math.min(box.width / 6, 48);
    let delta = 0;
    if (at.left < box.left + pad) delta = at.left - box.left - pad;
    else if (at.right > box.right - pad) delta = at.right - box.right + pad;
    if (delta !== 0) {
      if (typeof el.scrollBy === 'function') el.scrollBy({ left: delta });
      else el.scrollLeft += delta;
    }
    measure();
  }, [active, order, measure]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const index = services.indexOf(active);
    const forward = dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
    const backward = dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
    let next = -1;
    if (e.key === forward) next = (index + 1) % services.length;
    else if (e.key === backward) next = (index - 1 + services.length) % services.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = services.length - 1;
    if (next < 0) return;
    e.preventDefault();
    e.stopPropagation();
    const id = services[next];
    if (!id) return;
    scroller.current?.querySelector<HTMLElement>(`[data-service-tab="${id}"]`)?.focus();
    if (id !== active) onSelect(id);
  };

  return (
    <div
      ref={strip}
      data-streaming-tabs=""
      className="relative flex shrink-0 items-center gap-2 border-b border-[#1f1f1f] bg-[#000000] ps-[max(env(safe-area-inset-left,0px),var(--page-gutter))] pt-[env(safe-area-inset-top,0px)] text-[#a3a3a3] [--color-focus:#ffffff] [--color-glow:transparent]"
    >
      <MonitorPlay aria-hidden size={16} className="hidden shrink-0 text-[#6b6b6b] sm:block" />
      <div
        ref={scroller}
        role="tablist"
        aria-label={label}
        aria-orientation="horizontal"
        onKeyDown={onKeyDown}
        onScroll={measure}
        data-overflow-start={edges.start || undefined}
        data-overflow-end={edges.end || undefined}
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overscroll-x-contain py-1.5 pe-(--page-gutter) [@media(max-height:520px)]:py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={fadeMask(edges, dir)}
      >
        {services.map((id) => {
          const selected = id === active;
          const brand = serviceBrand(id);
          return (
            <button
              key={id}
              id={serviceTabId(id)}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={selected ? panelId : undefined}
              aria-label={brand.name}
              tabIndex={selected ? 0 : -1}
              data-service-tab={id}
              data-active={selected || undefined}
              onClick={() => {
                if (!selected) onSelect(id);
              }}
              onPointerEnter={() => preload(id)}
              onFocus={() => preload(id)}
              className={cn(
                // A short window (a phone held sideways, a zoomed desktop) gets a slimmer strip; a finger keeps its 44 px.
                'inline-flex h-[calc(34rem/15)] shrink-0 items-center rounded-full px-3.5 text-[calc(14rem/15)] leading-none outline-offset-2 select-none justify-center pointer-coarse:h-[calc(44rem/15)] pointer-coarse:min-w-[calc(44rem/15)] [@media(max-height:520px)_and_(pointer:fine)]:h-[calc(28rem/15)]',
                'focus-visible:outline-2 focus-visible:outline-focus',
                'motion-safe:transition-[background-color,color] motion-safe:duration-(--duration-fast)',
                !selected && 'hover:bg-[#1c1c1c] hover:text-[#ffffff] active:bg-[#262626]',
              )}
              style={selected ? { backgroundColor: brand.color, color: brand.ink } : undefined}
            >
              <ServiceWordmark id={id} compact={phone} className="pointer-events-none h-[1em] w-auto" />
            </button>
          );
        })}
      </div>
    </div>
  );
}
