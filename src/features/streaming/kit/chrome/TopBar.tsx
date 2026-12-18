import { ArrowLeft, Search, X } from 'lucide-react';
import type { KeyboardEvent, ReactElement } from 'react';
import { Link } from 'react-router';

import { serviceBrand } from '../loader/brands';
import { useOptionalServiceTheme } from '../loader/context';
import type { ChromeSearch, TopBarPage, TopBarProps } from './types';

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

  return (
    <header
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
