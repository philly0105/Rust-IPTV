import { Menu as MenuIcon, Settings as SettingsIcon } from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useRef, type KeyboardEvent, type WheelEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router';

import { useRpcQuery } from '@/api/query';
import { DEFAULT_SETTINGS, type Settings, type Source } from '@/api/types';
import { expiryState } from '@/features/sources/lib/account';
import { relativeTime } from '@/features/sources/lib/format';
import { BackButton, cn, focusableIn, IconButton, Tooltip, TOUCH_TARGET_SQUARE } from '@/ui';

import { ActivityMark, ActivityText } from './activityMarks';
import { BAR_TIGHTEST, useBarFit } from './barFit';
import { barCurrent, barLinks, readLastSource, SETUP_LINKS, sourcesFor, type BarLink } from './navigation';
import { HeadActions, HeadField, PanelToggle } from './PageHead';
import { routeSourceId } from './railLinks';
import { useRouteIntent } from './routeIntent';
import { useStreamingNav } from './streamingNav';
import { useShellStore } from './store';
import { useVisibleSources } from './useVisibleSources';
import { useSettingsValue } from './useSettings';
import { Wordmark } from './Wordmark';

/** Focuses the item the page takes Tab on (its main list or its first control): ArrowDown from the bar. */
export type IntoPage = () => void;

/**
 * The bar's items carry their own words twice, once unseen in the heavier weight of the current one
 * (`after:`), so a pill keeps its width when it becomes the place you are and the row never jumps.
 */
const LABEL =
  'grid justify-items-center after:invisible after:h-0 after:overflow-hidden after:font-semibold after:content-[attr(data-label)] after:select-none';

/** Widths follow the bar's step (useBarFit): roomy, then tighter, then icons with the current word. */
const itemClass = (current: boolean, dim = false) =>
  cn(
    'relative inline-flex h-10.5 shrink-0 items-center justify-center gap-1.75 rounded-control px-4.25 text-ui whitespace-nowrap select-none',
    'group-data-[fit=1]/bar:px-3.5 group-data-[fit=2]/bar:px-3 group-data-[fit=3]/bar:px-2.5 group-data-[fit=4]/bar:px-3',
    'motion-safe:transition-[color,background-color,scale] motion-safe:duration-(--duration-fast) motion-safe:active:scale-[0.96]',
    current ? 'bg-selected font-semibold text-fg' : cn('font-medium hover:bg-hover hover:text-fg active:bg-active', dim ? 'text-fg-subtle' : 'text-fg-muted'),
  );

function BarItem({ link, current, fit }: { link: BarLink; current: boolean; fit: number }) {
  const { t } = useTranslation('shell');
  const label = t(link.labelKey);
  // A rest on the link starts the page's code and first data.
  const intent = useRouteIntent(link.to);
  const Icon = link.icon;
  const icons = fit === BAR_TIGHTEST;
  const search = link.id === 'search';
  // Search gives up its word first: a magnifier says it alone.
  const hidden = (icons && !current) || (search && fit >= 3);
  return (
    <Tooltip content={hidden ? label : null} side="bottom" describe={false}>
      <Link
        {...intent}
        to={link.to}
        aria-current={current ? 'page' : undefined}
        data-nav={link.id}
        data-tour={search ? 'search' : undefined}
        className={cn(itemClass(current, link.dim), search && 'ms-1')}
      >
        {(icons || search) && <Icon aria-hidden size={18} strokeWidth={2.25} className="shrink-0" />}
        {hidden ? (
          <span className="sr-only">{label}</span>
        ) : (
          <span data-label={label} className={LABEL}>
            {label}
          </span>
        )}
        {link.activity && <ActivityMark kind={link.activity} placement="word" />}
        {link.activity && <ActivityText kind={link.activity} />}
      </Link>
    </Tooltip>
  );
}

const selectWarnDays = (s: Settings) => s.accountExpiryWarnDays;

/**
 * What "Sources and settings" has to say: a source whose last refresh failed, or one whose
 * subscription ran out or soon will. The dates are the ones Home and the Sources page asked for (the
 * query is only read here, never sent), so the bar adds no request to a provider.
 */
function useSetupNotice(sources: readonly Source[] | undefined): { text: string; bad: boolean } | null {
  const { t, i18n } = useTranslation(['shell', 'sources']);
  const warnDays = useSettingsValue(selectWarnDays).data ?? DEFAULT_SETTINGS.accountExpiryWarnDays;
  const statuses = useRpcQuery('account.statusAll', undefined, { enabled: false }).data;
  const failed = sources?.find((s) => s.lastError);
  if (failed) return { text: `${failed.name}, ${t('shell:sourceHasError')}`, bad: true };
  if (warnDays <= 0 || !statuses) return null;
  for (const source of sources ?? []) {
    const state = expiryState(
      statuses.find((s) => s.sourceId === source.id),
      warnDays,
    );
    if (state.kind === 'expired') return { text: `${source.name}, ${t('sources:accountBadgeExpired')}`, bad: true };
    if (state.kind === 'expiring') {
      return { text: `${source.name}, ${t('sources:accountBadgeExpires', { when: relativeTime(state.expDate, i18n.language) ?? '' })}`, bad: false };
    }
  }
  return null;
}

/** "Sources and settings" at the end of the bar, with a dot while a source needs a look. */
function SetupLink({ sources, current, fit }: { sources: readonly Source[] | undefined; current: boolean; fit: number }) {
  const { t } = useTranslation('shell');
  const to = SETUP_LINKS[0]!.to;
  const intent = useRouteIntent(to);
  const notice = useSetupNotice(sources);
  const label = t('sourcesAndSettings');
  const small = fit >= 2;
  return (
    <Tooltip
      content={
        small || notice ? (
          <>
            {small && <span className="block">{label}</span>}
            {notice && (
              <span dir="auto" className="block">
                {notice.text}
              </span>
            )}
          </>
        ) : null
      }
      side="bottom"
      describe={false}
    >
      <Link
        {...intent}
        to={to}
        aria-current={current ? 'page' : undefined}
        data-nav="setup"
        className={cn(
          'inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-control text-ui font-semibold whitespace-nowrap text-fg',
          'motion-safe:transition-[background-color,box-shadow,scale] motion-safe:duration-(--duration-fast) motion-safe:active:scale-[0.955]',
          small ? 'size-11' : 'ps-4 pe-4.5',
          current ? 'pill-dark-hover' : 'pill-dark hover:pill-dark-hover',
        )}
      >
        <span className="relative inline-flex">
          <SettingsIcon aria-hidden size={18} strokeWidth={2.25} />
          {notice && (
            <span
              aria-hidden
              data-setup-mark={notice.bad ? 'failed' : 'soon'}
              className={cn('absolute -end-0.75 -top-0.75 size-2.25 rounded-full ring-2 ring-deep', notice.bad ? 'bg-danger' : 'bg-warning')}
            />
          )}
        </span>
        {small ? <span className="sr-only">{label}</span> : <span>{label}</span>}
        {notice && <span className="sr-only">{`, ${notice.text}`}</span>}
      </Link>
    </Tooltip>
  );
}

/** The name of the app at the start of the bar, or Back on a page that has somewhere to go back to. */
function BarStart({ fit }: { fit: number }) {
  const { t } = useTranslation('shell');
  const back = useShellStore((s) => s.header?.back);
  if (back) return <BackButton onClick={back.onClick} label={back.label} className="shrink-0" data-testid="header-back" />;
  return (
    <Link to="/dashboard" aria-label={t('appName')} data-testid="bar-mark" className="flex h-11 min-w-0 shrink-0 items-center rounded-md pe-2 motion-safe:active:scale-[0.97]">
      <Wordmark words={fit < 2} />
    </Link>
  );
}

/**
 * Content passes under a bar that floats: once it does, the bar gets a backing in the room's colour,
 * faded out at its lower edge. Written to the element, not to state, so scrolling renders nothing.
 */
function useSolidOnScroll(ref: { readonly current: HTMLElement | null }): void {
  useEffect(() => {
    const main = document.getElementById('main');
    if (!main) return;
    let solid = false;
    const update = () => {
      const next = main.scrollTop > 8;
      if (next === solid) return;
      solid = next;
      ref.current?.toggleAttribute('data-solid', next);
    };
    main.addEventListener('scroll', update, { passive: true });
    update();
    return () => main.removeEventListener('scroll', update);
  }, [ref]);
}

/** A wheel over the floating bar scrolls the page under it, as it would anywhere else. */
function passWheel(e: WheelEvent): void {
  if (e.ctrlKey) return;
  document.getElementById('main')?.scrollBy({ top: e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY });
}

/** What passes under the bar fades out behind it. A row of tools held under it has a ground of its own (Tools.tsx), and this one would shade its chips. */
function Backing() {
  return (
    <span
      aria-hidden
      className="pointer-events-none! absolute inset-x-0 top-0 -bottom-5 -z-1 bg-bg opacity-0 room-wash mask-[linear-gradient(#000_60%,transparent)] group-data-solid/bar:opacity-100 motion-safe:transition-opacity [:root:has([data-page-tools][data-stuck])_&]:opacity-0"
    />
  );
}

const BAR = 'group/bar pointer-events-none absolute inset-x-0 top-0 z-[34] h-(--bar-height) items-center px-(--page-gutter) pt-[env(safe-area-inset-top,0px)] *:pointer-events-auto';

/**
 * The bar of places, floating over the top of every page (from sm up; a phone has its tabs at the
 * foot, TabBar.tsx): the app's name or Back, the places in the middle, and Sources and settings. It
 * has no edge of its own while the page is at its top, so a page's picture runs up behind it.
 *
 * One Tab stop per link, as any list of links; the left and right arrows move between them too and
 * Down goes into the page, for a remote control. It steps down through tighter layouts until it fits
 * (useBarFit), so it holds in every language and at every text size.
 *
 * Memoized (performance audit SH-1): it follows the location itself, so the shell's own re-renders pass it by.
 */
export const TopBar = memo(function TopBar({ intoPage }: { intoPage: IntoPage }) {
  const { t, i18n } = useTranslation('shell');
  const { pathname, search, state } = useLocation();
  const sources = useVisibleSources().data;
  const streaming = useStreamingNav().visible;
  const ref = useRef<HTMLElement>(null);
  // Live, Movies and Series open the source on show, else the one last opened.
  const own = routeSourceId(pathname);
  const links = barLinks(sources, own ?? readLastSource(), streaming);
  // The query that led to the Sources page counts only while there are no sources (sectionCurrent).
  const forSearch = sources?.length === 0 ? search : '';
  // The page of a source that is not there belongs to no place.
  const gone = !!own && !!sources && !sources.some((s) => s.id === own);
  const current = gone ? null : barCurrent(pathname, forSearch, state);
  const setup = SETUP_LINKS.some((l) => pathname === l.to || pathname.startsWith(`${l.to}/`)) && !sourcesFor(pathname, forSearch);
  // Back takes the place of the app's name, and is as long as its word is.
  const back = useShellStore((s) => (s.header?.back ? `back ${s.header.back.label ?? ''}` : ''));
  const fit = useBarFit(ref, `${i18n.language}|${links.map((l) => l.id).join()}|${back || t('appName')}`);
  useSolidOnScroll(ref);

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      intoPage();
      return;
    }
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const items = focusableIn(e.currentTarget);
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    const forward = (e.key === 'ArrowRight') !== (document.documentElement.dir === 'rtl');
    const next = items[at + (forward ? 1 : -1)];
    e.preventDefault();
    next?.focus();
  };

  return (
    <header
      ref={ref}
      data-testid="top-bar"
      data-fit={fit}
      onWheel={passWheel}
      onKeyDown={onKeyDown}
      className={cn(BAR, 'grid grid-cols-[1fr_auto_1fr] gap-4 data-[fit=4]:gap-2')}
    >
      <Backing />
      <span aria-hidden data-bar-rem="" className="pointer-events-none! absolute w-4" />
      <div data-bar="" className="justify-self-start">
        <BarStart fit={fit} />
      </div>
      <nav data-bar="" aria-label={t('mainNavigation')} data-testid="top-nav" data-tour="places" className="flex rounded-control p-1.25 pill-dark group-data-solid/bar:bg-deep">
        {links.map((link) => (
          <BarItem key={link.id} link={link} current={current === link.id} fit={fit} />
        ))}
      </nav>
      <div data-bar="" className="justify-self-end">
        <SetupLink sources={sources} current={setup} fit={fit} />
      </div>
    </header>
  );
});

/**
 * A phone's top bar: Back or the mark, the page's title, and the page's own actions and search. The
 * places are in the tab bar at the foot. A page with a picture at its top (header.bare) shows its
 * title here once its own has scrolled away.
 */
export const PhoneBar = memo(function PhoneBar() {
  const { t } = useTranslation('shell');
  const header = useShellStore((s) => s.header);
  const scrolledAway = useShellStore((s) => s.titleScrolledAway);
  const ref = useRef<HTMLElement>(null);
  useSolidOnScroll(ref);
  const shown = header?.bare && !scrolledAway ? undefined : header?.title;
  return (
    <header ref={ref} data-testid="top-bar" className={cn(BAR, 'flex gap-3')}>
      <Backing />
      {header?.back ? (
        <BackButton onClick={header.back.onClick} label={header.back.label} className="shrink-0" data-testid="header-back" />
      ) : (
        // The margin takes back what a finger's reach adds, so the mark keeps its place over the page's edge.
        <Link
          to="/dashboard"
          aria-label={t('appName')}
          data-testid="bar-mark"
          className={cn('flex size-9 shrink-0 items-center justify-center rounded-md pointer-coarse:-mx-[calc(5rem/15)]', TOUCH_TARGET_SQUARE)}
        >
          <Wordmark words={false} />
        </Link>
      )}
      {/* The title gives way to the page's search while it is in use (focused or holding a query). */}
      <div
        className={cn(
          'flex min-w-0 flex-1 items-baseline gap-3',
          shown && 'min-w-[min(8ch,30%)]',
          'group-has-[[data-shell-search]:focus]/bar:hidden group-has-[[data-shell-search]:not(:placeholder-shown)]/bar:hidden',
        )}
      >
        {shown ? (
          <p key={shown} dir="auto" title={shown} className="-my-[0.2em] truncate py-[0.2em] text-title motion-safe:animate-fade-in" data-testid="page-title">
            {shown}
          </p>
        ) : null}
      </div>
      <HeadActions />
      <PanelToggle />
      {header?.search && <HeadField search={header.search} phone />}
    </header>
  );
});

/**
 * The way back to the bar while a page has the whole window (header.stepAside, Multi-view on a
 * phone held sideways): a round Menu button in the corner, dark so it shows over any picture, which
 * opens the bar over the page. It takes focus back when the bar it opened closes (Escape, a press on the page).
 */
export function BarAsideButton() {
  const { t } = useTranslation('shell');
  const setNavPeek = useShellStore((s) => s.setNavPeek);
  const ref = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    // Only when focus went with the bar: a link in it may have opened a page that took it.
    if (asideOpened && (!document.activeElement || document.activeElement === document.body)) ref.current?.focus();
    asideOpened = false;
  }, []);
  return (
    <IconButton
      ref={ref}
      variant="secondary"
      label={t('showMenu')}
      tooltipSide="inline-end"
      tooltipTone="glass"
      icon={<MenuIcon aria-hidden size={18} />}
      aria-expanded={false}
      onClick={() => {
        asideOpened = true;
        setNavPeek(true);
      }}
      data-testid="bar-aside"
      className="fixed start-[calc(env(safe-area-inset-left,0px)+0.5rem)] top-[calc(env(safe-area-inset-top,0px)+0.5rem)] z-30"
    />
  );
}
/** Set when the floating Menu button opens the bar, so the button that comes back takes focus. */
let asideOpened = false;
