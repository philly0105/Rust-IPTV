import { ArrowLeft, ChevronDown, Menu as MenuIcon, Search, X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactElement } from 'react';
import { Link } from 'react-router';

import { serviceBrand } from '../loader/brands';
import { useOptionalServiceTheme } from '../loader/context';
import { fitBar } from './fold';
import type { ChromeNavItem, ChromeSearch, TopBarPage, TopBarProps } from './types';

/** An attribute that is present when `on`, absent otherwise, so CSS reads it as `[data-x]`. */
export function flag(on: boolean): '' | undefined {
  return on ? '' : undefined;
}

export function SearchField({ search, compact = false }: { search: ChromeSearch; compact?: boolean }): ReactElement {
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Escape empties a filled field first; with nothing to clear it reaches the frame, which blurs
    // the field and then leaves.
    if (e.key === 'Escape' && search.value) {
      e.stopPropagation();
      e.preventDefault();
      search.onChange('');
    }
  };
  return (
    <form
      role="search"
      data-svc="search"
      data-current={flag(search.current)}
      data-filled={flag(search.value.length > 0)}
      data-compact={flag(compact)}
      onSubmit={(e) => {
        e.preventDefault();
        search.onSubmit(search.value);
      }}
    >
      <Search aria-hidden size={16} data-svc="search-icon" />
      <input
        type="search"
        data-svc="search-input"
        data-page-search=""
        value={search.value}
        placeholder={search.placeholder}
        aria-label={search.label}
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        onChange={(e) => search.onChange(e.target.value)}
        onKeyDown={onKeyDown}
      />
    </form>
  );
}

function PageContext({ page, phone }: { page: TopBarPage; phone: boolean }): ReactElement {
  return (
    <div data-svc="page-context" data-has-back={flag(!!page.back)} data-phone={flag(phone)}>
      {page.back && (
        <button type="button" data-svc="back" onClick={page.back.onClick} aria-label={phone ? page.back.label : undefined}>
          <ArrowLeft aria-hidden size={18} data-svc="back-icon" className="rtl:rotate-180" />
          <span data-svc="back-label">{page.back.label}</span>
        </button>
      )}
      {page.title && (
        <p data-svc="page-title" dir="auto" title={page.title}>
          {page.title}
        </p>
      )}
    </div>
  );
}

/**
 * The section links folded into one button, for a bar too narrow to show them side by side. The
 * button names the section on show, so the bar still says where the user is; it opens a list of
 * the same links (a disclosure, not a menu: they are links that navigate).
 */
function NavFold({ nav, label }: { nav: readonly ChromeNavItem[]; label: string }): ReactElement {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const rootRef = useRef<HTMLElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const current = nav.find((n) => n.current);

  // A press anywhere else closes it.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (e.target instanceof Node && !rootRef.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [open]);

  const links = () => [...(rootRef.current?.querySelectorAll<HTMLElement>("[data-svc='nav-fold-link']") ?? [])];
  const focusLink = (at: number) => {
    const all = links();
    all[(at + all.length) % all.length]?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape' && open) {
      // Claimed here, so the frame's Escape (leave the tab) does not fire too.
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    e.stopPropagation();
    const all = links();
    const at = all.findIndex((l) => l === document.activeElement);
    if (!open) {
      setOpen(true);
      // The list renders on the next frame.
      requestAnimationFrame(() => focusLink(e.key === 'ArrowUp' ? -1 : Math.max(0, nav.findIndex((n) => n.current))));
      return;
    }
    focusLink(at < 0 ? 0 : at + (e.key === 'ArrowDown' ? 1 : -1));
  };

  const onBlur = (e: FocusEvent<HTMLElement>) => {
    if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
  };

  return (
    <nav ref={rootRef} data-svc="nav-fold" aria-label={label} hidden onKeyDown={onKeyDown} onBlur={onBlur}>
      <button
        ref={buttonRef}
        type="button"
        data-svc="nav-fold-button"
        data-open={flag(open)}
        aria-expanded={open}
        aria-controls={listId}
        aria-label={current ? undefined : label}
        onClick={() => setOpen((o) => !o)}
      >
        {current ? <span data-svc="nav-fold-label">{current.label}</span> : <MenuIcon aria-hidden size={18} data-svc="nav-fold-menu-icon" />}
        <ChevronDown aria-hidden size={16} data-svc="nav-fold-icon" />
      </button>
      <ul id={listId} data-svc="nav-fold-list" hidden={!open}>
        {nav.map((item) => (
          <li key={item.id} data-svc="nav-fold-item">
            <Link
              to={item.to}
              data-svc="nav-fold-link"
              data-nav-id={item.id}
              data-current={flag(item.current)}
              aria-current={item.current ? 'page' : undefined}
              onClick={() => setOpen(false)}
            >
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * Folds a desktop bar just enough for its parts to fit (see fold.ts): measured after every render
 * and whenever the bar's width or the words in it change.
 */
function useBarFold(barRef: { current: HTMLElement | null }, enabled: boolean): void {
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (bar && enabled) fitBar(bar);
  });
  useEffect(() => {
    const bar = barRef.current;
    if (!bar || !enabled) return;
    let frame = 0;
    const refit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fitBar(bar));
    };
    // The bar's own width does not change with the fold, so observing it cannot loop.
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(refit);
    ro?.observe(bar);
    // The page's controls change their words (the language menu names the language on show).
    const mo = typeof MutationObserver === 'undefined' ? null : new MutationObserver(refit);
    const end = bar.querySelector("[data-svc='top-bar-end']");
    if (end) mo?.observe(end, { subtree: true, childList: true, characterData: true });
    // The look's fonts arrive after its first paint and change every width.
    void document.fonts?.ready.then(refit);
    return () => {
      cancelAnimationFrame(frame);
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [barRef, enabled]);
}

/**
 * The service's top bar. Every part carries a `data-svc` hook; a look restyles it from CSS under
 * its own `:root[data-service='<id>']`, or replaces it through `components.TopBar` with these props.
 */
export function TopBar({ service, nav, search, exit, labels, phone, page, scrolled, overlay, navAlign }: TopBarProps): ReactElement {
  const brand = useOptionalServiceTheme()?.brand ?? serviceBrand(service);
  const home = nav.find((n) => n.id === 'home');
  const anyCurrent = nav.some((n) => n.current) || search.current;
  // The page names itself in the bar when it has a Back control (a title page, a See all) or when
  // no section link marks where the user is; otherwise the marked link already says it.
  const context = page && (page.back || !anyCurrent) ? page : null;
  const phoneBack = phone && !!context?.back;
  // On a phone the field shows only on the search page, where it shares the bar with Back.
  const searching = phone && search.current;
  const barRef = useRef<HTMLElement>(null);
  useBarFold(barRef, !phone && nav.length > 0);

  return (
    <header
      ref={barRef}
      data-svc="top-bar"
      data-variant={overlay ? 'overlay' : 'solid'}
      data-scrolled={flag(scrolled)}
      data-nav-align={navAlign}
      data-phone={flag(phone)}
      data-has-back={flag(!!context?.back)}
      data-searching={flag(searching)}
    >
      <div data-svc="top-bar-inner">
        <div data-svc="top-bar-lead">
          {phoneBack && context ? (
            <PageContext page={context} phone />
          ) : (
            <Link to={home?.to ?? '.'} data-svc="brand-link" aria-label={brand.name}>
              <brand.Wordmark className="svc-wordmark" />
            </Link>
          )}
        </div>
        {!phone && nav.length > 0 && (
          <nav data-svc="nav" aria-label={labels.navigation}>
            <ul data-svc="nav-list">
              {nav.map((item) => (
                <li key={item.id} data-svc="nav-item">
                  <Link
                    to={item.to}
                    data-svc="nav-link"
                    data-nav-id={item.id}
                    data-current={flag(item.current)}
                    aria-current={item.current ? 'page' : undefined}
                  >
                    <span data-svc="nav-label">{item.label}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
        {!phone && nav.length > 0 && <NavFold nav={nav} label={labels.navigation} />}
        <div data-svc="top-bar-end">
          {!phoneBack && context && !phone && <PageContext page={context} phone={false} />}
          {!phoneBack && context && phone && !context.back && <PageContext page={context} phone />}
          {(!phone || searching) && <SearchField search={search} compact={phone} />}
          {page?.actions && <div data-svc="top-bar-actions">{page.actions}</div>}
          <button type="button" data-svc="exit" onClick={exit.onClick} aria-label={exit.label} title={exit.label}>
            <X aria-hidden size={20} data-svc="exit-icon" />
            <span data-svc="exit-label">{exit.label}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
