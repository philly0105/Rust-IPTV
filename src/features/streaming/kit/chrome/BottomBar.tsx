import { Bookmark, Clapperboard, House, Layers, Search, type LucideIcon } from 'lucide-react';
import { useId, type ReactElement } from 'react';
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

interface ItemProps {
  id: keyof typeof ICONS;
  to: string;
  label: string;
  /** A fuller wording than the short word on show, read as the link's description; left out when it says the same. */
  description?: string;
  current: boolean;
}

function Item({ id, to, label, description, current }: ItemProps): ReactElement {
  const Icon = ICONS[id];
  const descriptionId = useId();
  return (
    <li data-svc="bottom-bar-cell">
      <Link
        to={to}
        aria-describedby={description ? descriptionId : undefined}
        data-svc="bottom-bar-item"
        data-nav-id={id}
        data-current={flag(current)}
        aria-current={current ? 'page' : undefined}
      >
        <Icon aria-hidden size={22} data-svc="bottom-bar-icon" />
        <span data-svc="bottom-bar-label">{label}</span>
      </Link>
      {description && (
        <span id={descriptionId} hidden>
          {description}
        </span>
      )}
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
        {/* The cell is a fifth of a phone: the short word fits it where "Search Netflix" would be cut
            off. The word on show is also the link's name, so a voice-control user can say what they
            see in every language; the long label follows as its description, so a screen reader
            still hears which service it searches. */}
        <Item
          id="search"
          to={search.to}
          label={labels.search}
          description={search.label !== labels.search ? search.label : undefined}
          current={search.current}
        />
      </ul>
    </nav>
  );
}
