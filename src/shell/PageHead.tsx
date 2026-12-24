import { ListTree } from 'lucide-react';
import { memo, useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router';

import { ChipRow, cn, IconButton, PAGE_COLUMN, SearchInput, TOUCH_BAND, useChipInView } from '@/ui';

import { ActivityMark, ActivityText } from './activityMarks';
import { LIBRARY_LINKS, libraryLink, SETUP_LINKS, sourcesFor, type NavLinkDef } from './navigation';
import { useRouteIntent } from './routeIntent';
import { useShellStore, type HeaderState } from './store';

/**
 * The window title: the page's, or the one it set for the window (documentTitle). A leaf of its own,
 * because it follows the page while the bars step aside too.
 */
export function DocumentTitle() {
  const { t } = useTranslation('shell');
  const windowTitle = useShellStore((s) => s.header?.documentTitle || s.header?.title);
  const appName = t('appName');
  useEffect(() => {
    document.title = windowTitle ? `${windowTitle} · ${appName}` : appName;
  }, [windowTitle, appName]);
  return null;
}

/** The page's own buttons (header.actions). They clip sideways only; the margin keeps their focus rings. */
export function HeadActions() {
  const actions = useShellStore((s) => s.header?.actions);
  if (!actions) return null;
  return (
    <div data-testid="header-actions" className="flex min-w-0 items-center gap-2 overflow-x-clip [overflow-clip-margin:0.25rem]">
      {actions}
    </div>
  );
}

/** Opens the page's details where they are a drawer (ContextPanel); from 1440 px they stand beside the page. */
export function PanelToggle({ className }: { className?: string }) {
  const { t } = useTranslation('shell');
  const hasPanel = useShellStore((s) => s.contextPanel !== null);
  const open = useShellStore((s) => s.panelOpen);
  const setOpen = useShellStore((s) => s.setPanelOpen);
  if (!hasPanel) return null;
  return (
    <IconButton
      label={open ? t('hideDetails') : t('showDetails')}
      icon={<ListTree size={18} className="rtl:-scale-x-100" />}
      aria-expanded={open}
      aria-haspopup="dialog"
      onClick={() => setOpen(!open)}
      className={cn('shrink-0', className)}
      data-testid="panel-toggle"
    />
  );
}

/**
 * The page's own search field (header.search). Ctrl+F and `/` focus it (data-shell-search). On a
 * phone it folds into a magnifier until it is used.
 */
export function HeadField({ search, phone = false, className }: { search: NonNullable<HeaderState['search']>; phone?: boolean; className?: string }) {
  return (
    <SearchInput
      className={cn(
        !phone && 'w-[clamp(14rem,22vw,21rem)] shrink',
        /*
          Below sm a fixed-width field would squeeze the page title to its first
          letter, so the search folds into a search-icon button: the same input,
          only narrow and borderless, so a click, Tab or Ctrl+F still lands in it.
          Focused or holding a query, it unfolds over the title's space.
        */
        phone && [
          'w-11 min-w-0 shrink-0 focus-within:flex-1 has-[input:not(:placeholder-shown)]:flex-1',
          '[&:not(:focus-within):has(input:placeholder-shown)>svg]:start-[calc(50%-8px)]',
          // The field's own padding is wider than the button: with it the input would run past the bar's end.
          '[&:not(:focus-within)>input:placeholder-shown]:cursor-pointer [&:not(:focus-within)>input:placeholder-shown]:px-0 [&:not(:focus-within)>input::placeholder]:text-transparent',
        ],
        className,
      )}
      value={search.value}
      onChange={search.onChange}
      onSubmit={search.onSubmit}
      onKeyDown={search.onKeyDown}
      placeholder={search.placeholder}
      label={search.label}
      ref={search.inputRef}
      onFocus={search.onFocus}
      aria-controls={search.controls}
      disabled={search.disabled}
      data-shell-search=""
      shortcut={phone ? undefined : 'mod+f'}
    />
  );
}

/**
 * The line of quiet text after the title. When the page names an `end` it must keep (a count), only
 * the text before it truncates, so a narrow window shows "MegaTV 6 mo… 30,132 channels" rather than
 * losing the count (v-live-15).
 */
function Subtitle({ text, end }: { text: string; end?: string }) {
  const head = end && text.endsWith(end) ? text.slice(0, -end.length) : null;
  return (
    <p
      dir="auto"
      title={text}
      className={cn('min-w-0 text-ui text-fg-muted', head === null ? 'truncate' : 'flex whitespace-pre')}
      data-testid="page-subtitle"
    >
      {head === null ? (
        text
      ) : (
        <>
          {/* Not `truncate`: it would drop the space before the count. */}
          <span className="min-w-0 overflow-hidden text-ellipsis">{head}</span>
          <span className="shrink-0">{end}</span>
        </>
      )}
    </p>
  );
}

function HeadTab({ link, current }: { link: NavLinkDef; current: boolean }) {
  const { t } = useTranslation('shell');
  const intent = useRouteIntent(link.to);
  const Icon = link.icon;
  return (
    <Link
      {...intent}
      to={link.to}
      aria-current={current ? 'page' : undefined}
      data-head-tab={link.to}
      className={cn(
        'inline-flex h-9 shrink-0 items-center gap-2 rounded-control px-3.5 text-ui whitespace-nowrap motion-safe:transition-colors motion-safe:duration-(--duration-fast)',
        // High enough on touch for the row, which clips, to leave room for the band in compact density too.
        TOUCH_BAND,
        'pointer-coarse:min-h-[calc(37.5rem/15)]',
        current ? 'font-semibold on-pale' : 'font-medium text-fg-muted hover:bg-hover hover:text-fg active:bg-active',
      )}
    >
      <Icon aria-hidden size={16} strokeWidth={2.25} />
      {t(link.labelKey)}
      {link.activity && <ActivityMark kind={link.activity} placement="end" />}
      {link.activity && <ActivityText kind={link.activity} />}
    </Link>
  );
}

/** The pages that share a head: Library's, and Sources with Settings. Links, so each keeps its address. */
function HeadTabs({ label, links, current }: { label: string; links: readonly NavLinkDef[]; current: string | undefined }) {
  const [row, setRow] = useState<HTMLDivElement | null>(null);
  useChipInView(row, current, (list) => list.querySelector<HTMLElement>('[aria-current="page"]'));
  return (
    <nav aria-label={label} data-testid="head-tabs" className="min-w-0 max-w-full">
      <ChipRow ref={setRow} wrapperClassName="rounded-control p-1 pill-dark" className="rounded-control" gap="gap-0.5">
        {links.map((link) => (
          <HeadTab key={link.to} link={link} current={link.to === current} />
        ))}
      </ChipRow>
    </nav>
  );
}

/** The head's tabs for the page on show: Library's pages, or Sources and Settings; null for any other. */
function useHeadTabs(phone: boolean): { title: string | null; tabs: ReactNode } | null {
  const { t } = useTranslation('shell');
  const { pathname, search } = useLocation();
  const library = libraryLink(pathname);
  if (library) {
    const label = t('navGroupLibrary');
    // One of your videos has a name of its own and a way back; one source's favorites and one of your
    // lists are chosen on the page itself.
    const own = pathname === library.to || pathname.startsWith('/s/') || pathname.startsWith('/lists/');
    return own ? { title: label, tabs: <HeadTabs label={label} links={LIBRARY_LINKS} current={library.to} /> } : null;
  }
  const setup = SETUP_LINKS.find((l) => pathname === l.to || pathname.startsWith(`${l.to}/`));
  // With no sources, Live TV and the others lead to the Sources page: it is their first step then.
  if (!setup || sourcesFor(pathname, search)) return null;
  // On a phone a section of Settings opens over their list, with a name of its own and a way back.
  if (phone && pathname !== setup.to) return null;
  return { title: null, tabs: <HeadTabs label={t('sourcesAndSettings')} links={SETUP_LINKS} current={setup.to} /> };
}

/**
 * The top of a page, from what the page put in the shell store (useShellHeader): its title, the tabs
 * it shares with its neighbours, a line of quiet text, its buttons and its search. It is part of the
 * page and scrolls away with it. A page with a picture of its own at the top draws all of this
 * itself (header.bare). On a phone the title, the buttons and the search are in the bar (PhoneBar)
 * and only the tabs are here.
 *
 * The title is not a heading: each page owns its single <h1> (C16).
 */
export const PageHead = memo(function PageHead({ phone }: { phone: boolean }) {
  const header = useShellStore((s) => s.header);
  const shared = useHeadTabs(phone);
  if (!header || header.bare) return null;
  if (phone) return shared ? <div className="shrink-0 px-(--page-gutter) pt-1 pb-4">{shared.tabs}</div> : null;
  const title = shared?.title ?? header.title;
  if (!title && !shared && !header.actions && !header.search) return null;
  return (
    <div
      data-testid="page-head"
      className={cn('flex shrink-0 flex-wrap items-center gap-x-5 gap-y-3 px-(--page-gutter) pt-4 pb-6', header.column && ['w-full', PAGE_COLUMN])}
    >
      <div className="flex min-w-0 max-w-full items-center gap-x-5">
        {title && (
          // Beside tabs it is one short word that stays whole: the tabs scroll instead. A script taller
          // than the line (Arabic) keeps its marks: the room for them takes none on the page.
          <p dir="auto" title={title} className={cn('text-page', shared ? 'shrink-0 whitespace-nowrap' : '-my-[0.2em] min-w-0 truncate py-[0.2em]')} data-testid="page-title">
            {title}
          </p>
        )}
        {shared?.tabs}
      </div>
      {header.subtitle && <Subtitle text={header.subtitle} end={header.subtitleEnd} />}
      {(header.actions || header.search) && (
        <div className="ms-auto flex min-w-0 items-center gap-2">
          <HeadActions />
          <PanelToggle className="min-[1440px]:hidden" />
          {header.search && <HeadField search={header.search} />}
        </div>
      )}
      {!header.actions && !header.search && <PanelToggle className="ms-auto min-[1440px]:hidden" />}
    </div>
  );
});
