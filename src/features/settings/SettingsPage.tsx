import { clsx } from 'clsx';
import {
  CalendarRange,
  Captions,
  ChevronRight,
  Clapperboard,
  // recording:
  CircleDot,
  DatabaseBackup,
  Download,
  Info,
  Keyboard,
  LockKeyhole,
  MonitorPlay,
  Palette,
  Play,
  SlidersHorizontal,
  Smartphone,
  Star,
  TvMinimalPlay,
  type LucideIcon,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type PointerEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router';

import { isDesktop } from '@/api/transport';
import { ParentalSection } from '@/features/parental/ParentalSection';
import { useGoBack } from '@/features/vod/hooks/useBackKey';
import { useShell } from '@/shell';
import { SETTING_TARGETS, settingTarget, type SettingTarget } from '@/shell/settingTargets';
import { useMediaQuery } from '@/shell/useMediaQuery';
import { cn, Page, SearchInput, SHEET } from '@/ui';
import { SaveFeedback, SectionError, SectionSkeleton, SETTINGS_ROW, TOUCH_ONLY_QUERY, type SaveState } from './components';
import { FindResults, Place, useFound } from './find';
import type { SettingsPatch } from './lib/patch';
import { useSettingsQuery, useUpdateSettings } from './lib/useUpdateSettings';
import { AboutSection } from './sections/AboutSection';
import { AppearanceSection } from './sections/AppearanceSection';
import { BackupSection } from './sections/BackupSection';
import { DownloadsSection } from './sections/DownloadsSection';
import { EpgSection } from './sections/EpgSection';
import { EverydaySection } from './sections/EverydaySection';
import { GeneralSection } from './sections/GeneralSection';
import { MetadataSection } from './sections/MetadataSection';
import { PlaybackSection } from './sections/PlaybackSection';
import { PlayersSection } from './sections/PlayersSection';
// recording:
import { RecordingSection } from './sections/RecordingSection';
import { RemoteSection } from './sections/RemoteSection';
import { ShortcutsSection } from './sections/ShortcutsSection';
import { StreamingSection } from './sections/StreamingSection';
import { SubtitlesSection } from './sections/SubtitlesSection';
import { isSectionId, SECTION_IDS, type SectionId, type SectionProps } from './sections/types';

interface Section {
  icon: LucideIcon;
  label: string;
  /** What is in it, in a line: the phone's list of sections, and search results that lead to it. */
  lead: string;
  component: ComponentType<SectionProps>;
  /** Search shows its rows themselves. The others are panels and lists, which it links to. */
  rows?: true;
}

const SECTIONS: Record<SectionId, Section> = {
  everyday: { icon: Star, label: 'sectionEveryday', lead: 'sectionEverydayLead', component: EverydaySection },
  general: { icon: SlidersHorizontal, label: 'sectionGeneral', lead: 'sectionGeneralLead', component: GeneralSection, rows: true },
  appearance: { icon: Palette, label: 'sectionAppearance', lead: 'sectionAppearanceLead', component: AppearanceSection, rows: true },
  playback: { icon: Play, label: 'sectionPlayback', lead: 'sectionPlaybackLead', component: PlaybackSection, rows: true },
  subtitles: { icon: Captions, label: 'sectionSubtitles', lead: 'sectionSubtitlesLead', component: SubtitlesSection, rows: true },
  players: { icon: MonitorPlay, label: 'sectionPlayers', lead: 'sectionPlayersLead', component: PlayersSection, rows: true },
  epg: { icon: CalendarRange, label: 'sectionEpg', lead: 'sectionEpgLead', component: EpgSection, rows: true },
  // recording:
  recording: { icon: CircleDot, label: 'sectionRecording', lead: 'recordingSectionHint', component: RecordingSection, rows: true },
  downloads: { icon: Download, label: 'sectionDownloads', lead: 'sectionDownloadsLead', component: DownloadsSection, rows: true },
  metadata: { icon: Clapperboard, label: 'sectionMetadata', lead: 'sectionMetadataLead', component: MetadataSection, rows: true },
  streaming: { icon: TvMinimalPlay, label: 'sectionStreaming', lead: 'sectionStreamingLead', component: StreamingSection, rows: true },
  parental: { icon: LockKeyhole, label: 'sectionParental', lead: 'sectionParentalLead', component: ParentalSection },
  remote: { icon: Smartphone, label: 'sectionRemote', lead: 'sectionRemoteLead', component: RemoteSection },
  backup: { icon: DatabaseBackup, label: 'sectionBackup', lead: 'sectionBackupLead', component: BackupSection },
  shortcuts: { icon: Keyboard, label: 'sectionShortcuts', lead: 'sectionShortcutsLead', component: ShortcutsSection },
  about: { icon: Info, label: 'sectionAbout', lead: 'sectionAboutLead', component: AboutSection },
};

/** Where `/settings` opens on a wide window, and any address that names no section. */
const FIRST: SectionId = 'everyday';

/**
 * The sections this host offers. External players run only in the desktop app, and the core
 * refuses their paths and arguments in server mode, so the browser has no External players section.
 */
export function sectionAvailable(id: SectionId): boolean {
  return isDesktop || id !== 'players';
}

/** Defined beside the rows, which use it too (Playback's Double-click to play). */
export { TOUCH_ONLY_QUERY };

/**
 * Below this width Settings is a list of sections that opens one at a time (the phone layout);
 * from it up the page has a sticky section nav on the inline start, beside the section.
 */
export const PHONE_QUERY = '(max-width: 767.98px)';

/**
 * The list of sections. `sidebar`: a column beside the section on show, whose pill is pale. `list`:
 * the phone's Settings page, one row per section with a line about it, opening that section.
 */
export function SettingsNav({ current, variant = 'sidebar' }: { current?: SectionId; variant?: 'sidebar' | 'list' }) {
  const { t } = useTranslation('settings');
  const touchOnly = useMediaQuery(TOUCH_ONLY_QUERY);
  const sections = SECTION_IDS.filter((id) => sectionAvailable(id) && !(touchOnly && id === 'shortcuts' && id !== current));
  const currentRef = useRef<HTMLAnchorElement>(null);
  // On a low window the column scrolls by itself: the section on show starts in view.
  useLayoutEffect(() => {
    currentRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [current]);

  if (variant === 'list') {
    return (
      <nav aria-label={t('navLabel')} className={SHEET} data-testid="settings-nav-list">
        <ul className="flex flex-col divide-y divide-divider">
          {sections.map((id) => {
            const { icon: Icon, label, lead } = SECTIONS[id];
            return (
              // No overflow-hidden to round the first and last row: it would clip their focus ring.
              // They round themselves, and the ring is drawn inside the row.
              <li key={id} className="group/row">
                <Link
                  to={`/settings/${id}`}
                  // The section's Back goes back in history from here (see SettingsPage).
                  state={{ fromSettingsList: true }}
                  className="flex min-h-17 items-center gap-4 px-5 py-3 group-first/row:rounded-t-sheet group-last/row:rounded-b-sheet hover:bg-hover focus-visible:outline-offset-[-3px] active:bg-active motion-safe:transition-colors"
                >
                  <Icon aria-hidden size={22} className="shrink-0 text-fg-muted" />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-body font-medium text-fg">{t(label)}</span>
                    {/* Two lines, not one cut mid-word: at phone width most leads run past one. */}
                    <span className="line-clamp-2 text-body-sm text-fg-muted">{t(lead)}</span>
                  </span>
                  <ChevronRight aria-hidden size={18} className="shrink-0 text-fg-subtle rtl:rotate-180" />
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    );
  }

  return (
    <nav aria-label={t('navLabel')} data-testid="settings-nav">
      <ul className="flex flex-col gap-0.5">
        {sections.map((id) => {
          const { icon: Icon, label } = SECTIONS[id];
          const active = id === current;
          return (
            <li key={id}>
              <Link
                ref={active ? currentRef : undefined}
                to={`/settings/${id}`}
                // The sections are one page to someone who came for a setting: Back leaves Settings.
                replace
                aria-current={active ? 'page' : undefined}
                className={clsx(
                  // Lower on a low window, so all of them show without scrolling where that can be.
                  'flex min-h-11 scroll-my-8 items-center gap-3.5 rounded-control px-4 py-1 text-ui focus-visible:outline-offset-[-2px]',
                  '[@media(50rem<=height<60rem)_and_(pointer:fine)]:min-h-10 [@media(height<50rem)_and_(pointer:fine)]:min-h-9',
                  'motion-safe:transition-[color,background-color,scale] motion-safe:active:scale-[0.97]',
                  active ? 'font-semibold on-pale' : 'font-medium text-fg-muted hover:bg-hover hover:text-fg',
                )}
              >
                {/* Lit up in the chosen one: a fill that lets the drawing inside it show, solid where there is none. */}
                <Icon aria-hidden size={20} className={clsx('shrink-0', active && 'fill-current', active && Icon !== Star && Icon !== Play && '[fill-opacity:0.28]')} />
                <span className="line-clamp-2 min-w-0">{t(label)}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** How long a setting opened by a link (`#<setting>`) stays marked: long enough to find on a slow paint. */
const MARK_MS = 2500;
const MARK = 'bg-selected';
const MARK_FADE = ['motion-safe:transition-[background-color]', 'motion-safe:duration-(--duration-slow)'];
/** What a deep link may focus in a settings row or group. */
const SETTING_CONTROL = 'summary, button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';

/**
 * `#<setting>` in the URL (the palette's single-setting entries, `src/shell/settingTargets.ts`):
 * scrolls to the setting and marks it for a moment. It is found by an element with that id, else by
 * the label its row (or its group's heading) draws, so the link holds wherever in the section the
 * setting moves. A section fills in over a few frames, so it looks for up to 1.5 s. Keyboard focus
 * moves to the setting's control (the group's first control for a group heading), so a keyboard user
 * who asked for a setting starts on it (v-setup-04).
 */
function useSettingAnchor(ready: boolean) {
  const { hash, key } = useLocation();
  const { i18n } = useTranslation();
  useEffect(() => {
    const id = decodeURIComponent(hash.slice(1));
    if (!ready || !id) return;
    const target = settingTarget(id);
    const label = target ? i18n.t(target.label) : undefined;
    const find = (): HTMLElement | null => {
      const page = document.querySelector('[data-testid="settings-page"]');
      const own = document.getElementById(id);
      const byId = own && page?.contains(own) ? own : undefined;
      const el = byId ?? (label ? [...(page?.querySelectorAll<HTMLElement>('h3, label') ?? [])].find((n) => n.textContent?.trim() === label) : undefined);
      return el ?? null;
    };
    const deadline = Date.now() + 1500;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let marked: HTMLElement | null = null;
    const step = () => {
      const found = find();
      if (!found) {
        if (Date.now() < deadline) timer = setTimeout(step, 50);
        return;
      }
      // A row for a setting of its own, the whole group for a heading or a group's id.
      const row = found.closest<HTMLElement>('[data-settings-row]');
      const el = row ?? found.closest<HTMLElement>('[data-settings-group]') ?? found;
      marked = el;
      // What folds away is opened: someone asked for what is in it.
      if (el instanceof HTMLDetailsElement) el.open = true;
      el.scrollIntoView({ block: row ? 'center' : 'start' });
      const forId = found instanceof HTMLLabelElement ? found.htmlFor : '';
      const control = (forId ? document.getElementById(forId) : null) ?? el.querySelector<HTMLElement>(SETTING_CONTROL);
      control?.focus({ preventScroll: true });
      el.classList.add(...MARK_FADE, MARK);
      timer = setTimeout(() => el.classList.remove(MARK), MARK_MS);
    };
    step();
    return () => {
      clearTimeout(timer);
      marked?.classList.remove(MARK);
    };
  }, [ready, hash, key, i18n]);
}

/**
 * What was typed in "Search settings", per history entry: a result can lead to another section, and
 * Back from there shows the results again. Forgotten with the app.
 */
const typed = new Map<string, string>();

function useFindText(): [string, (text: string) => void] {
  const { key } = useLocation();
  const [, changed] = useState(0);
  const set = useCallback(
    (text: string) => {
      if (text) typed.set(key, text);
      else typed.delete(key);
      changed((n) => n + 1);
    },
    [key],
  );
  return [typed.get(key) ?? '', set];
}

/** A result that is no row of its own (a list, a panel, a whole section): a link to where it is. */
function FoundLink({ to, name, help, words, testId }: { to: string; name: string; help?: string; words?: string; testId: string }) {
  const { shown, section } = useFound(name, `${help ?? ''} ${words ?? ''}`);
  if (!shown) return null;
  return (
    <Link to={to} className={cn(SETTINGS_ROW, 'gap-6 hover:bg-hover focus-visible:outline-offset-[-3px] active:bg-active motion-safe:transition-colors')} data-testid={testId}>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex flex-wrap items-baseline gap-x-2.5">
          <span className="text-body font-medium text-fg">{name}</span>
          {section && section !== name ? <span className="text-caption text-fg-subtle">{section}</span> : null}
        </span>
        {help ? <span className="max-w-[36rem] text-body-sm text-pretty text-fg-muted">{help}</span> : null}
      </span>
      <ChevronRight aria-hidden size={18} className="shrink-0 text-fg-subtle rtl:rotate-180" />
    </Link>
  );
}

/** A section's part of the results: its rows that match, then links to what is not a row. */
function FoundInSection({ id, settings, update }: SectionProps & { id: SectionId }) {
  const { t, i18n } = useTranslation(['settings', 'shell']);
  const { label, lead, rows, component: Rows } = SECTIONS[id];
  const links = SETTING_TARGETS.filter((s: SettingTarget) => s.section === id && (!rows || s.block));
  const keywords = `shell:settings${id[0]!.toUpperCase()}${id.slice(1)}Keywords`;
  return (
    <Place section={t(label)}>
      {rows ? (
        <Rows settings={settings} update={update} />
      ) : (
        <FoundLink to={`/settings/${id}`} name={t(label)} help={t(lead)} words={t(keywords)} testId={`settings-found-${id}`} />
      )}
      {links.map((s) => (
        <FoundLink key={s.id} to={`/settings/${id}#${s.id}`} name={i18n.t(s.label)} testId={`settings-found-${s.id}`} />
      ))}
    </Place>
  );
}

/** Every setting that has the words typed, from all sections, each with its own control. */
function Found({ text, ...props }: SectionProps & { text: string }) {
  const { t } = useTranslation('settings');
  return (
    <section className={cn(SHEET, 'py-2')} aria-labelledby="settings-section-title" data-testid="settings-found">
      <h2 id="settings-section-title" className="sr-only">
        {t('findTitle')}
      </h2>
      <FindResults
        text={text}
        summary={(count) => (
          <>
            {count === 0 ? <p className="px-5 py-8 text-fg-muted @md:px-7">{t('findNone', { query: text })}</p> : null}
            <p role="status" className="sr-only">
              {count === 0 ? '' : t('findCount', { count })}
            </p>
          </>
        )}
      >
        {/* Everyday has nothing of its own: each of its rows is found in the section it is from. */}
        {SECTION_IDS.filter((id) => id !== 'everyday' && sectionAvailable(id)).map((id) => (
          <FoundInSection key={id} id={id} {...props} />
        ))}
      </FindResults>
    </section>
  );
}

/** How long the "Saved" confirmation stays up after the last successful save. */
export const SAVED_VISIBLE_MS = 2000;

/** A press this recent names the row a save came from; older, the focused row does. */
const PRESS_WINDOW_MS = 1500;

/** The settings row `el` is in, by its `data-settings-row` id. */
function rowOf(el: EventTarget | Element | null): string | null {
  return el instanceof Element ? (el.closest('[data-settings-row]')?.getAttribute('data-settings-row') ?? null) : null;
}

/**
 * Wraps `update` so the page can confirm every save: "Saving..." while any request is in
 * flight, then "Saved" for a moment, beside the row that changed (SS-17). The row is the one the
 * user last pressed (a switch in WebKit does not take focus on a click), or else the one holding
 * focus (keyboard, a field committing on blur). Failures already toast with a retry, so they
 * just clear the indicator.
 */
function useSaveStatus(update: (patch: SettingsPatch) => Promise<boolean>) {
  const [status, setStatus] = useState<{ state: SaveState; rowId: string | null }>({ state: 'idle', rowId: null });
  const inFlight = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const press = useRef<{ row: string | null; at: number }>({ row: null, at: 0 });
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const tracked = useCallback(
    async (patch: SettingsPatch): Promise<boolean> => {
      if (timer.current) clearTimeout(timer.current);
      const pressed = Date.now() - press.current.at < PRESS_WINDOW_MS ? press.current.row : null;
      const rowId = pressed ?? rowOf(document.activeElement);
      inFlight.current += 1;
      setStatus({ state: 'saving', rowId });
      let ok = false;
      try {
        ok = await update(patch);
      } finally {
        inFlight.current -= 1;
        if (inFlight.current === 0) {
          setStatus((s) => ({ state: ok ? 'saved' : 'idle', rowId: s.rowId }));
          if (ok) timer.current = setTimeout(() => setStatus((s) => ({ state: 'idle', rowId: s.rowId })), SAVED_VISIBLE_MS);
        }
      }
      return ok;
    },
    [update],
  );
  const onPointerDownCapture = useCallback((e: PointerEvent) => {
    press.current = { row: rowOf(e.target), at: Date.now() };
  }, []);
  return { status, update: tracked, onPointerDownCapture };
}

/** Polite live region confirming saves; always mounted so screen readers hear the change. The visible mark is in the row. */
function SaveStatus({ state }: { state: SaveState }) {
  const { t } = useTranslation('settings');
  return (
    <p role="status" aria-live="polite" data-testid="settings-save-status" data-state={state} className="sr-only">
      {state === 'saving' ? t('saving') : state === 'saved' ? t('saved') : ''}
    </p>
  );
}

export function SettingsPage() {
  const { section } = useParams();
  const { t } = useTranslation('settings');
  const { setHeader } = useShell();
  const phone = useMediaQuery(PHONE_QUERY);
  const query = useSettingsQuery();
  const save = useSaveStatus(useUpdateSettings());
  const location = useLocation();
  const navigate = useNavigate();
  const goBack = useGoBack('/dashboard');
  const [text, setText] = useFindText();
  const finding = text.trim() !== '';
  // `/settings` itself: the phone's list of sections; a wider window goes straight to the first.
  const index = section === undefined;
  const valid = isSectionId(section) && sectionAvailable(section);
  const current: SectionId = valid ? section : FIRST;
  // A phone shows one section at a time: the header names it and holds the way back to the list.
  const phoneSection = phone && valid;
  const fromList = (location.state as { fromSettingsList?: boolean } | null)?.fromSettingsList === true;
  // A link to a setting that has moved to another section since (a bookmark, an old backup's last page).
  const target = settingTarget(location.hash);
  const moved = valid && target && target.section !== section && isSectionId(target.section) ? target : undefined;
  useSettingAnchor(valid && !moved && !finding && !!query.data);

  // The header keeps one function: which way is back is read when it is pressed.
  const back = useRef(goBack);
  back.current = () => {
    if (!phoneSection) return goBack();
    // From the list, back in history: a pushed /settings would leave list and sections taking turns
    // in history, so the system back from the list went to the section just left instead of out of
    // Settings. Opened any other way (a deep link, the command palette, a link in another section),
    // the list replaces this section.
    if (fromList) navigate(-1);
    else navigate('/settings', { replace: true });
  };
  const label = t(SECTIONS[current].label);
  useLayoutEffect(() => {
    if (!valid && !index) return;
    const onClick = () => back.current();
    if (phone) {
      setHeader(phoneSection ? { title: label, documentTitle: t('title'), back: { onClick, label: t('allSettings') } } : { title: t('title'), back: { onClick } });
      return;
    }
    // The list of sections says which one is on show; the head says only where the user is.
    setHeader({
      title: t('title'),
      column: true,
      back: { onClick },
      search: {
        value: text,
        onChange: setText,
        placeholder: t('findPlaceholder'),
        // Enter goes on to the first setting found.
        onSubmit: () => document.querySelector<HTMLElement>(`[data-testid="settings-found"] :is(${SETTING_CONTROL})`)?.focus(),
      },
    });
  }, [setHeader, t, valid, index, phone, phoneSection, label, text, setText]);

  if (index && !phone) return <Navigate to={`/settings/${FIRST}`} replace />;
  if (!index && !valid) return <Navigate to={`/settings/${FIRST}`} replace />;
  if (moved) return <Navigate to={`/settings/${moved.section}#${moved.id}`} replace />;

  const Section = SECTIONS[current].component;
  /** The section or the results, once the settings are read. */
  const body = (ready: (props: SectionProps) => ReactNode) => (
    <SaveFeedback.Provider value={save.status}>
      {query.isPending ? (
        <SectionSkeleton />
      ) : query.isError ? (
        <SectionError error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        ready({ settings: query.data, update: save.update })
      )}
    </SaveFeedback.Provider>
  );

  if (index) {
    return (
      <Page width="column" className="@container flex flex-col gap-4" data-testid="settings-page" onPointerDownCapture={save.onPointerDownCapture}>
        <h1 className="sr-only">{t('title')}</h1>
        <SearchInput value={text} onChange={setText} placeholder={t('findPlaceholder')} data-shell-search="" />
        {finding ? body((props) => <Found text={text} {...props} />) : <SettingsNav variant="list" />}
        <SaveStatus state={save.status.state} />
      </Page>
    );
  }

  return (
    <Page width="column" data-testid="settings-page" onPointerDownCapture={save.onPointerDownCapture}>
      {/* The page's single h1 (C16) matches the header title; each section's own title is its h2,
          for screen readers: the list beside it, or a phone's header, already names the section. */}
      <h1 className="sr-only">{phone ? label : t('title')}</h1>
      <div className="flex items-start gap-8">
        {phone ? null : (
          // Stays put down a long section, just under the bar (its offset counts from the outlet's own
          // padding, which clears the bar). Never taller than what the window has left under the
          // page's head, so the section on show is in sight from the start; a list that does not fit
          // scrolls by itself and fades out where it goes on. The pills start before the column by
          // their own padding, so their icons stand under the page's title.
          <aside
            className="sticky top-2 -ms-3.5 max-h-[calc(100dvh-var(--top-bar)-var(--player-bar-inset,0px)-6.75rem)] w-68 shrink-0 overflow-y-auto pb-6 scrollbar-none [mask-image:linear-gradient(to_bottom,#000_calc(100%-1.5rem),transparent)] max-lg:w-60"
            data-testid="settings-sidebar"
            data-arrow-column=""
          >
            <SettingsNav current={finding ? undefined : current} />
          </aside>
        )}
        {/* Its own container: rows lay out by the sheet's width, not the window's. */}
        <div
          key={finding ? 'found' : current}
          className="@container min-w-0 flex-1 motion-safe:animate-rise"
          // The shell's skip link lands on the section's first control, past the section nav.
          data-skip-target="first"
          data-arrow-column=""
        >
          {body((props) => (finding ? <Found text={text} {...props} /> : <Section {...props} />))}
        </div>
      </div>
      <SaveStatus state={save.status.state} />
    </Page>
  );
}
