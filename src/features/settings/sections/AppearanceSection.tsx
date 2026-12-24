import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { ACCENTS, DENSITIES, UI_SCALE_MAX, UI_SCALE_MIN } from '@/api/types';
import type { Accent, CoverSize, DashboardRails, Density, Settings, Theme } from '@/api/types';
import { clampUiScale, pictureSeed, previewAppearance, useTheme } from '@/shell';
import { Button, Radio as RadioInput, Slider, TEXT_LINK, cn } from '@/ui';
import { ACCENT_ROOM_SEEDS, roomColors, type RoomSeed } from '@/ui/room';
import { intlLocale } from '@/lib/intl';

import { SLIDER_ROW, SLIDER_TRACK, SLIDER_VALUE, Segmented, SettingsGroup, SettingsRow, SettingsSection, SwitchRow } from '../components';
import { railsPatch } from '../lib/patch';
import { RoomPreview } from './RoomPreview';
import type { SectionProps } from './types';

/** Home's rows in the order it shows them, by the names they have there. */
const RAILS: { rail: keyof DashboardRails; label: string; hint?: string }[] = [
  { rail: 'hero', label: 'railHero' },
  { rail: 'continueWatching', label: 'vod:upNext', hint: 'railUpNextHint' },
  { rail: 'liveFavorites', label: 'shell:railOnNow', hint: 'railOnNowHint' },
  { rail: 'recentlyAdded', label: 'railRecentlyAdded' },
  { rail: 'myList', label: 'railMyList' },
  { rail: 'recentlyWatchedLive', label: 'shell:railRecentLive' },
  { rail: 'favoriteMoviesAndSeries', label: 'shell:railFavoriteVod' },
  { rail: 'tmdbTrending', label: 'shell:railTrending' },
  { rail: 'recentSources', label: 'shell:railRecentSources', hint: 'railSourcesHint' },
];

const ACCENT_LABEL_KEYS: Record<Accent, string> = {
  amber: 'accentAmber',
  teal: 'accentTeal',
  violet: 'accentViolet',
  rose: 'accentRose',
  lime: 'accentLime',
  sky: 'accentSky',
  coral: 'accentCoral',
};

const DENSITY_LABEL_KEYS: Record<Density, string> = {
  comfortable: 'densityComfortable',
  compact: 'densityCompact',
};

/** What a choice made of a picture looks like chosen: a pale frame around it and its name in a pale pill. */
const PICK = 'group flex min-w-0 cursor-pointer flex-col items-center gap-2 rounded-lg';
const PICK_ART = 'relative isolate block w-full overflow-hidden rounded-lg outline-offset-3 outline-pale motion-safe:transition-[outline-color,scale] motion-safe:group-active:scale-[0.97]';
const PICK_NAME = 'max-w-full rounded-[1rem] px-3 py-1 text-center text-balance break-words motion-safe:transition-colors';
const pickArt = (chosen: boolean) => cn(PICK_ART, chosen ? 'outline-3' : 'outline-0 inset-ring inset-ring-edge');
const pickName = (chosen: boolean) => cn(PICK_NAME, chosen ? 'font-semibold on-pale' : 'font-medium text-fg-muted group-hover:bg-hover group-hover:text-fg');

/** The hairline over a preview: on a dark room in a dark room, nothing else says where it ends. */
function PreviewEdge() {
  return <span aria-hidden className="absolute inset-0 rounded-lg inset-ring inset-ring-edge" />;
}

const accentOf = (settings: Settings): Accent => ((ACCENTS as readonly string[]).includes(settings.accent) ? settings.accent : 'amber');

/** The colour a choice fixes the room to; "From the picture" shows the one the picture gives it now. */
const seedOf = (accent: Accent): RoomSeed => (accent === 'amber' ? pictureSeed() : ACCENT_ROOM_SEEDS[accent]);

/** A sunset over water, for the choice that takes its colour from whatever picture is on screen. */
function anyPicture(): string {
  const { violet, rose, coral, teal } = ACCENT_ROOM_SEEDS;
  return `linear-gradient(115deg, ${[violet, rose, coral, teal].map((seed) => roomColors(seed, 'dark').light).join(', ')})`;
}

const THEMES: { value: Theme; label: string }[] = [
  { value: 'dark', label: 'themeDark' },
  { value: 'light', label: 'themeLight' },
  { value: 'system', label: 'themeSystem' },
];

/** The optimistic settings cache feeds the shell's ThemeSync, which applies a new theme at once. */
export function ThemeRow({ settings, update }: SectionProps) {
  const { t } = useTranslation('settings');
  return (
    <SettingsRow label={t('theme')}>
      {({ id }) => (
        <Segmented<Theme>
          id={id}
          label={t('theme')}
          value={settings.theme}
          options={THEMES.map((o) => ({ value: o.value, label: t(o.label) }))}
          onChange={(theme) => void update({ theme })}
        />
      )}
    </SettingsRow>
  );
}

/** The themes as the rooms they make, three across at every width: a three-way choice is not worth a phone's whole screen. */
function ThemeCards({ settings, update }: SectionProps) {
  const { t } = useTranslation('settings');
  const seed = seedOf(accentOf(settings));
  const dark = roomColors(seed, settings.oledBlack === true ? 'oled' : 'dark');
  const light = roomColors(seed, 'light');
  return (
    <SettingsRow label={t('theme')} stack>
      {() => (
        <div role="radiogroup" aria-label={t('theme')} className="grid grid-cols-3 gap-3 @md:gap-5">
          {THEMES.map((o) => {
            const chosen = o.value === settings.theme;
            return (
              <label key={o.value} className={cn(PICK, 'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-6 has-[:focus-visible]:outline-focus')}>
                {/* The radio itself stays for its meaning and its arrow keys; the picture and the name are what is seen. */}
                <span className="sr-only">
                  <RadioInput
                    name="settings-theme"
                    value={o.value}
                    checked={chosen}
                    onChange={() => void update({ theme: o.value })}
                    data-testid={`theme-${o.value}`}
                  />
                </span>
                <span className={cn(pickArt(chosen), 'aspect-[16/10]')}>
                  <RoomPreview room={o.value === 'light' ? light : dark} />
                  {/* The other half of "match": the light room across the corner. */}
                  {o.value === 'system' ? <RoomPreview room={light} className="[clip-path:polygon(100%_0,100%_100%,0_100%)]" /> : null}
                  <PreviewEdge />
                </span>
                <span className={cn(pickName(chosen), 'text-ui @max-md:text-body-sm')}>{t(o.label)}</span>
              </label>
            );
          })}
        </div>
      )}
    </SettingsRow>
  );
}

function OledRow({ settings, update }: SectionProps) {
  const { t } = useTranslation('settings');
  const { resolved } = useTheme();
  return (
    <SwitchRow
      label={t('oledBlack')}
      description={resolved === 'light' ? t('oledBlackLightHint') : t('oledBlackHint')}
      checked={settings.oledBlack === true}
      onChange={(oledBlack) => void update({ oledBlack })}
      testId="oled-black"
    />
  );
}

/**
 * The colour of the room: from the picture on screen, or one that stays. Swatches of the rooms they
 * make, as a radio group with the keys of a SegmentedControl: left and right move and choose
 * (flipped in right-to-left locales), Home and End jump to the ends, up and down go on.
 */
function ColorRow({ settings, update }: SectionProps) {
  const { t } = useTranslation('settings');
  const { resolved } = useTheme();
  const groupRef = useRef<HTMLDivElement>(null);
  const value = accentOf(settings);
  const theme = resolved === 'dark' && settings.oledBlack === true ? 'oled' : resolved;
  const choose = (accent: Accent) => {
    if (accent !== value) void update({ accent });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const i = ACCENTS.indexOf(value);
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    let next: number | null = null;
    if (e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) next = (i + 1) % ACCENTS.length;
    else if (e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) next = (i - 1 + ACCENTS.length) % ACCENTS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = ACCENTS.length - 1;
    if (next === null) return;
    e.preventDefault();
    const accent = ACCENTS[next]!;
    choose(accent);
    groupRef.current?.querySelector<HTMLElement>(`[data-accent-option="${accent}"]`)?.focus();
  };

  return (
    <SettingsRow label={t('accent')} description={t('accentHint')} stack>
      {({ describedBy }) => (
        <div
          ref={groupRef}
          role="radiogroup"
          aria-label={t('accent')}
          aria-describedby={describedBy}
          data-testid="accent-picker"
          className="grid grid-cols-[repeat(auto-fit,minmax(5rem,1fr))] gap-x-3 gap-y-4"
        >
          {ACCENTS.map((a) => {
            const chosen = a === value;
            return (
              <button
                key={a}
                type="button"
                role="radio"
                aria-checked={chosen}
                tabIndex={chosen ? 0 : -1}
                data-accent-option={a}
                data-testid={`accent-${a}`}
                onClick={() => choose(a)}
                onKeyDown={onKeyDown}
                className={cn(PICK, 'focus-visible:outline-offset-6')}
              >
                <span className={cn(pickArt(chosen), 'aspect-[3/2]')}>
                  <RoomPreview small room={roomColors(seedOf(a), theme)} picture={a === 'amber' ? anyPicture() : undefined} />
                  <PreviewEdge />
                </span>
                <span className={cn(pickName(chosen), 'text-caption')}>{t(ACCENT_LABEL_KEYS[a])}</span>
              </button>
            );
          })}
        </div>
      )}
    </SettingsRow>
  );
}

const SCALE_STEP = 0.05;

/**
 * Interface size slider with a preview: the whole app resizes through
 * previewAppearance, and the value is saved on release (pointer up, key up,
 * blur). Keyboard arrows step by 5 %, preview at once and save each step.
 *
 * While the pointer drags, only the readout follows it; the app
 * resizes when the pointer lets go. Resizing mid-drag rescales the track under
 * the pointer, so the same pointer position maps to another value and the
 * thumb flips back and forth between two sizes.
 */
function ScaleControl({
  value,
  onCommit,
  id,
  describedBy,
}: {
  value: number;
  onCommit: (v: number) => Promise<boolean>;
  id: string;
  describedBy?: string;
}) {
  const { t, i18n } = useTranslation('settings');
  const [draft, setDraft] = useState(value);
  const editing = useRef(false);
  const dragging = useRef(false);
  const seq = useRef(0);
  useEffect(() => {
    if (!editing.current) setDraft(value);
  }, [value]);
  // Leaving the page mid-drag drops the unsaved preview.
  useEffect(() => () => previewAppearance(null), []);

  const pct = (v: number) => new Intl.NumberFormat(intlLocale(i18n.language), { style: 'percent', maximumFractionDigits: 0 }).format(v);

  const commit = (v: number) => {
    editing.current = false;
    dragging.current = false;
    const mine = ++seq.current;
    if (v === value) {
      previewAppearance(null);
      return;
    }
    // The preview stays up until the save settles, so the size never flickers back.
    previewAppearance({ uiScale: v });
    void onCommit(v).then(() => {
      if (mine === seq.current && !editing.current) previewAppearance(null);
    });
  };

  const onInput = (raw: number) => {
    const v = clampUiScale(raw / 100);
    editing.current = true;
    seq.current++;
    setDraft(v);
    if (!dragging.current) previewAppearance({ uiScale: v });
  };

  const atDefault = Math.abs(value - 1) < 1e-9 && Math.abs(draft - 1) < 1e-9;

  // Reset keeps its place while hidden at 100 %, so the slider never moves under the pointer when a
  // drag away from 100 % brings it up. In a narrow column (a phone), where the control has a line of
  // its own under the label, Reset goes last: the slider then starts at the row's edge like every
  // other control there.
  return (
    <div className={SLIDER_ROW}>
      <Button
        variant="ghost"
        size="sm"
        data-testid="ui-scale-reset"
        className={cn('@max-md:order-last', atDefault && 'invisible')}
        onClick={() => {
          setDraft(1);
          commit(1);
        }}
      >
        {t('uiScaleReset')}
      </Button>
      <Slider
        id={id}
        min={Math.round(UI_SCALE_MIN * 100)}
        max={Math.round(UI_SCALE_MAX * 100)}
        step={Math.round(SCALE_STEP * 100)}
        value={Math.round(draft * 100)}
        aria-describedby={describedBy}
        aria-valuetext={pct(draft)}
        data-testid="ui-scale"
        onValueChange={onInput}
        onPointerDown={() => {
          dragging.current = true;
        }}
        onPointerUp={() => commit(draft)}
        onPointerCancel={() => commit(draft)}
        onKeyUp={(e) => {
          if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End' || e.key.startsWith('Page')) commit(draft);
        }}
        onBlur={() => {
          if (editing.current) commit(draft);
        }}
        className={SLIDER_TRACK}
      />
      <output htmlFor={id} aria-live="polite" className={SLIDER_VALUE} data-testid="ui-scale-value">
        {pct(draft)}
      </output>
    </div>
  );
}

export function UiScaleRow({ settings, update }: SectionProps) {
  const { t } = useTranslation('settings');
  return (
    <SettingsRow label={t('uiScale')} description={t('uiScaleHint')}>
      {({ id, describedBy }) => <ScaleControl id={id} describedBy={describedBy} value={clampUiScale(settings.uiScale)} onCommit={(v) => update({ uiScale: v })} />}
    </SettingsRow>
  );
}

export function AppearanceSection(props: SectionProps) {
  const { settings, update } = props;
  const { t } = useTranslation('settings');

  return (
    <SettingsSection title={t('sectionAppearance')} testId="settings-appearance">
      <SettingsGroup title={t('themeGroup')}>
        <ThemeCards {...props} />
        <OledRow {...props} />
        <ColorRow {...props} />
      </SettingsGroup>

      <SettingsGroup title={t('sizeGroup')}>
        <UiScaleRow {...props} />
        <SettingsRow label={t('density')} description={t('densityHint')}>
          {({ id }) => (
            <Segmented<Density>
              id={id}
              label={t('density')}
              value={settings.density === 'compact' ? 'compact' : 'comfortable'}
              options={DENSITIES.map((d) => ({ value: d, label: t(DENSITY_LABEL_KEYS[d]) }))}
              onChange={(density) => void update({ density })}
            />
          )}
        </SettingsRow>
        <SettingsRow label={t('coverSize')} description={t('coverSizeHint')}>
          {({ id }) => (
            <Segmented<CoverSize>
              id={id}
              label={t('coverSize')}
              value={settings.coverSize}
              options={[
                { value: 'small', label: t('coverSmall') },
                { value: 'medium', label: t('coverMedium') },
                { value: 'large', label: t('coverLarge') },
              ]}
              onChange={(coverSize) => void update({ coverSize })}
            />
          )}
        </SettingsRow>
      </SettingsGroup>

      {/* A description only while its rows can't act: with Home on, "choose which rows appear" would
          only repeat the switches. */}
      <SettingsGroup title={t('dashboard')} description={settings.showDashboard ? undefined : t('railsOffHint')}>
        <SwitchRow
          label={t('showDashboard')}
          description={t('showDashboardHint')}
          checked={settings.showDashboard}
          onChange={(showDashboard) => void update({ showDashboard })}
          testId="toggle-showDashboard"
        />
        {RAILS.map(({ rail, label, hint }) => {
          // Off while TMDB is off shows what Home will really do, whatever was saved.
          const needsTmdb = rail === 'tmdbTrending' && !settings.tmdb.enabled;
          return (
            <SwitchRow
              key={rail}
              label={t(label)}
              description={
                needsTmdb ? (
                  <Trans t={t} i18nKey="railTrendingNeedsTmdb" components={{ tmdb: <Link to="/settings/metadata" className={TEXT_LINK} /> }} />
                ) : hint ? (
                  t(hint, { row: t('vod:upNext') })
                ) : undefined
              }
              checked={settings.dashboardRails[rail] && !needsTmdb}
              disabled={!settings.showDashboard || needsTmdb}
              onChange={(v) => void update(railsPatch(settings, rail, v))}
              testId={`toggle-rail-${rail}`}
            />
          );
        })}
      </SettingsGroup>
    </SettingsSection>
  );
}
