import { Bookmark, Clapperboard, House, Layers, Search, type LucideIcon } from 'lucide-react';
import type { ReactElement } from 'react';
import { Link } from 'react-router';

import { flag } from './TopBar';
import type { BottomBarProps, ChromeNavItem } from './types';

const ICONS: Record<ChromeNavItem['id'] | 'search', LucideIcon> = {
  home: House,
  series: Layers,
  movies: Clapperboard,
  'my-list': Bookmark,
  search: Search,
};

function Item({ id, to, label, current }: { id: keyof typeof ICONS; to: string; label: string; current: boolean }): ReactElement {
  const Icon = ICONS[id];
  return (
    <li data-svc="bottom-bar-cell">
      <Link
        to={to}
        data-svc="bottom-bar-item"
        data-nav-id={id}
        data-current={flag(current)}
        aria-current={current ? 'page' : undefined}
      >
        <Icon aria-hidden size={22} data-svc="bottom-bar-icon" />
        <span data-svc="bottom-bar-label">{label}</span>
      </Link>
    </li>
  );
}

/**
 * The phone bottom bar: the section links and Search, in the place and at the height of the app's
 * own tab bar, which the takeover hides. A look restyles it under `[data-svc='bottom-bar']` or
 * replaces it through `components.BottomBar`.
 */
export function BottomBar({ nav, search, labels }: BottomBarProps): ReactElement {
  return (
    <nav data-svc="bottom-bar" aria-label={labels.navigation} data-toast-avoid="">
      <ul data-svc="bottom-bar-list" style={{ gridTemplateColumns: `repeat(${nav.length + 1}, minmax(0, 1fr))` }}>
        {nav.map((item) => (
          <Item key={item.id} id={item.id} to={item.to} label={item.label} current={item.current} />
        ))}
        <Item id="search" to={search.to} label={search.label} current={search.current} />
      </ul>
    </nav>
  );
}
