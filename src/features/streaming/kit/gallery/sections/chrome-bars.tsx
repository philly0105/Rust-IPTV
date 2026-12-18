import { Plus, Share2 } from 'lucide-react';
import type { ReactNode } from 'react';

import { SERVICE_NAMES } from '@/api/types';
import { IconButton } from '@/ui';

import { BottomBar as KitBottomBar } from '../../chrome/BottomBar';
import { TopBar as KitTopBar } from '../../chrome/TopBar';
import type { BottomBarProps, ChromeNavItem, ChromeSearch, TopBarProps } from '../../chrome/types';
import type { GalleryContext, GallerySection } from '../types';

const noop = () => {};

function navItems(current: ChromeNavItem['id'] | null): ChromeNavItem[] {
  return (
    [
      ['home', 'Home'],
      ['series', 'Series'],
      ['movies', 'Movies'],
      ['my-list', 'My List'],
    ] as const
  ).map(([id, label]) => ({ id, label, to: `#nav-${id}`, current: id === current }));
}

function searchProps(name: string, value = '', current = false): ChromeSearch {
  return { value, onChange: noop, onSubmit: noop, label: `Search ${name}`, placeholder: 'Titles, people, genres', current, to: '#search' };
}

/** Invented key art: layered gradients in the look's own colours, so the bar is judged over a busy image. */
const ARTWORK =
  'radial-gradient(ellipse 60% 90% at 78% 30%, var(--color-accent-solid), transparent 70%), ' +
  'radial-gradient(ellipse 50% 80% at 20% 80%, var(--color-accent-mark), transparent 70%), ' +
  'linear-gradient(120deg, var(--color-surface-3), var(--color-bg))';

function Frame({ label, art = false, narrow = false, children }: { label: string; art?: boolean; narrow?: boolean; children: ReactNode }) {
  return (
    <figure className="m-0 flex min-w-0 flex-col gap-2">
      <div
        className={narrow ? 'relative w-full max-w-[26rem] overflow-hidden rounded-lg ring-1 ring-edge' : 'relative w-full overflow-hidden rounded-lg ring-1 ring-edge'}
        style={{ background: art ? ARTWORK : 'var(--color-bg)', minHeight: art ? '9rem' : undefined }}
      >
        {children}
      </div>
      <figcaption className="text-sm text-fg-subtle">{label}</figcaption>
    </figure>
  );
}

function Bars({ service, theme, phone }: GalleryContext) {
  const name = SERVICE_NAMES[service];
  const TopBar = theme.components?.TopBar ?? KitTopBar;
  const BottomBar = theme.components?.BottomBar ?? KitBottomBar;
  const base = (over: Partial<TopBarProps>): TopBarProps => ({
    service,
    nav: navItems('home'),
    search: searchProps(name),
    exit: { label: 'Exit', onClick: noop },
    labels: { navigation: `${name} sections`, back: 'Back' },
    phone,
    page: null,
    scrolled: false,
    overlay: false,
    navAlign: theme.layout.navAlign,
    ...over,
  });
  const actions = (
    <>
      <IconButton label="Add to My List" icon={<Plus aria-hidden size={18} />} />
      <IconButton label="Share" icon={<Share2 aria-hidden size={18} />} />
    </>
  );
  // What the real search page hands the bar: Back, its title and the tab's actions.
  const searchPage = { title: 'Search', back: { label: 'Back', onClick: noop } };
  const bottom: BottomBarProps = { service, nav: navItems('series'), search: searchProps(name), labels: { navigation: `${name} sections`, search: 'Search' } };

  return (
    <div className="grid gap-6 px-(--page-gutter)">
      <Frame label="Overlay, at the top of the page: floating over the banner" art>
        <TopBar {...base({ overlay: true })} />
      </Frame>
      <Frame label="Overlay, after scrolling: the bar takes its fill" art>
        <TopBar {...base({ overlay: true, scrolled: true, nav: navItems('movies') })} />
      </Frame>
      <Frame label={phone ? 'Solid: the section links are in the bottom bar' : 'Solid, section links at the start'}>
        <TopBar {...base({ navAlign: 'start', nav: navItems('series') })} />
      </Frame>
      {!phone && (
        <Frame label="Solid, section links centred">
          <TopBar {...base({ navAlign: 'center', nav: navItems('my-list') })} />
        </Frame>
      )}
      {!phone && (
        <Frame label="A narrow window: the search field folds to its icon until focused">
          <div className="max-w-[46rem]">
            <TopBar {...base({ nav: navItems('home') })} />
          </div>
        </Frame>
      )}
      <Frame label="A title page: Back, the page title and the page's own actions">
        <TopBar {...base({ nav: navItems(null), page: { title: 'The Long Quiet Harbour', back: { label: 'Back', onClick: noop }, actions } })} />
      </Frame>
      <Frame label="The search page: Back, the field filled and marked current">
        <TopBar {...base({ nav: navItems(null), search: searchProps(name, 'harbour', true), page: { ...searchPage, actions } })} />
      </Frame>
      {!phone && <div className="grid gap-6 sm:grid-cols-2">
        <Frame label="Phone top bar" art narrow>
          <TopBar {...base({ phone: true, overlay: true })} />
        </Frame>
        <Frame label="Phone top bar on a title page" narrow>
          <TopBar {...base({ phone: true, nav: navItems(null), page: { title: 'The Long Quiet Harbour', back: { label: 'Back', onClick: noop }, actions } })} />
        </Frame>
        <Frame label="Phone top bar on the search page" narrow>
          <TopBar {...base({ phone: true, nav: navItems(null), search: searchProps(name, 'harbour', true), page: { ...searchPage, actions } })} />
        </Frame>
        <Frame label="Phone bottom bar, Series current" narrow>
          <div style={{ height: 'calc(56rem / 15)' }}>
            <BottomBar {...bottom} />
          </div>
        </Frame>
      </div>}
      {phone && (
        <Frame label="Bottom bar, Series current">
          <div style={{ height: 'calc(56rem / 15)' }}>
            <BottomBar {...bottom} />
          </div>
        </Frame>
      )}
    </div>
  );
}

export const section: GallerySection = {
  id: 'chrome-bars',
  title: 'Top bar and bottom bar',
  order: 10,
  render: (ctx) => <Bars {...ctx} />,
};
