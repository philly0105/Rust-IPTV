import { useTranslation } from 'react-i18next';

import { useRpcQuery } from '@/api/query';
import { isDesktop } from '@/api/transport';
import type { Settings, StreamFormat, VideoPlayer } from '@/api/types';

import { useMediaQuery } from '@/shell/useMediaQuery';
import { Badge, Button, Select, errorDescription } from '@/ui';
import { SETTINGS_ROW, Segmented, SettingsBlock, SettingsGroup, SettingsRow, SettingsSection, SwitchRow, TOUCH_ONLY_QUERY } from '../components';
import type { SectionProps } from './types';

type BoolKey = {
  [K in keyof Settings]-?: Settings[K] extends boolean ? K : never;
}[keyof Settings];

/** One on/off setting; its switch carries `toggle-<key>`, so each setting stays findable. */
export function ToggleRow({ settings, update, setting, label, hint }: SectionProps & { setting: BoolKey; label: string; hint: string }) {
  const { t } = useTranslation('settings');
  return (
    <SwitchRow
      label={t(label)}
      description={t(hint)}
      checked={settings[setting]}
      onChange={(v) => void update({ [setting]: v })}
      testId={`toggle-${setting}`}
    />
  );
}

export function NextEpisodeRow(props: SectionProps) {
  return <ToggleRow {...props} setting="playerAutoplayNextEpisode" label="autoplayNext" hint="autoplayNextHint" />;
}

/** Which player opens channels, catch-up and movies. A browser has the built-in one only, and says so. */
function PlayerRows({ settings, update }: SectionProps) {
  const { t } = useTranslation('settings');
  const caps = useRpcQuery('player.capabilities', undefined, { staleTime: 60_000 });

  const players: { value: VideoPlayer; label: string; hint: string; available: boolean; note?: string }[] = [
    { value: 'html5', label: t('playerBuiltIn'), hint: t('playerBuiltInHint'), available: true },
  ];
  const embedded = caps.data?.embeddedMpv ?? false;
  // The list keeps its shape while the capabilities load (L3-visual-10): no placeholder above it that
  // goes away again. Only the desktop app can embed mpv, so there the row is always listed, available
  // until the answer says otherwise and then with the reason; in the browser it appears only if chosen.
  const selected = [settings.livePlayer ?? settings.player, settings.catchupPlayer ?? settings.player, settings.vodPlayer ?? settings.player];
  const embeddedPending = caps.isPending && (isDesktop || selected.includes('embedded-mpv'));
  if (embedded || isDesktop || selected.includes('embedded-mpv')) {
    players.push({
      value: 'embedded-mpv',
      label: t('playerEmbeddedMpv'),
      hint: t('playerEmbeddedMpvHint'),
      available: embedded || embeddedPending,
      note: embedded || embeddedPending ? undefined : (caps.data?.reason ?? t('playerEmbeddedUnavailable')),
    });
  }
  // External players run only in the desktop app; the core refuses `player.openExternal` elsewhere.
  if (isDesktop) {
    players.push(
      {
        value: 'mpv',
        label: t('playerMpv'),
        hint: t('playerExternalHint', { player: 'mpv' }),
        available: true,
        note: caps.data && !caps.data.mpvPath ? t('playerNotFound', { player: 'mpv' }) : undefined,
      },
      {
        value: 'vlc',
        label: t('playerVlc'),
        hint: t('playerExternalHint', { player: 'VLC' }),
        available: true,
        note: caps.data && !caps.data.vlcPath ? t('playerNotFound', { player: 'VLC' }) : undefined,
      },
    );
  }
  // Older settings had one choice for every stream. Each row uses it until the user selects
  // its own player. Video.js and desktop-only choices in the browser play through built-in.
  const current = (value: VideoPlayer): VideoPlayer =>
    value === 'videojs' || (!isDesktop && (value === 'mpv' || value === 'vlc')) ? 'html5' : value;
  const rows = [
    { key: 'livePlayer' as const, label: t('livePlayer'), hint: t('livePlayerHint') },
    { key: 'catchupPlayer' as const, label: t('catchupPlayer'), hint: t('catchupPlayerHint') },
    { key: 'vodPlayer' as const, label: t('vodPlayer'), hint: t('vodPlayerHint') },
  ];

  return (
    <>
      {caps.isError ? (
        <SettingsBlock testId="player-caps-error">
          <div role="alert" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-body-sm">
            <span className="min-w-0 flex-1 text-danger">
              {t('capabilitiesFailed')} {errorDescription(caps.error)}
            </span>
            <Button size="sm" variant="secondary" onClick={() => void caps.refetch()}>
              {t('retry')}
            </Button>
          </div>
        </SettingsBlock>
      ) : null}
      {players.length === 1 ? (
        // One radio with nothing to choose reads as broken, so it is a plain line saying what
        // plays, with where the others live.
        <SettingsBlock className={`${SETTINGS_ROW} gap-6`} testId="player-only">
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-body font-medium text-fg">{players[0]!.label}</span>
            <span className="text-body-sm text-fg-muted">
              {players[0]!.hint} {t('playerDesktopOnlyNote')}
            </span>
          </span>
          <Badge>{t('playerInUse')}</Badge>
        </SettingsBlock>
      ) : (
        rows.map(({ key, label, hint }) => {
          const value = current(settings[key] ?? settings.player);
          const choice = players.find((p) => p.value === value);
          return (
            <SettingsRow key={key} label={label} description={choice?.note ?? hint}>
              {({ id, describedBy }) => (
                <Select
                  id={id}
                  aria-describedby={describedBy}
                  className="w-auto"
                  value={value}
                  options={players.map((p) => ({
                    value: p.value,
                    label: p.label,
                    disabled: !p.available && value !== p.value,
                  }))}
                  onValueChange={(player) => void update({ [key]: player as VideoPlayer })}
                  data-testid={`select-${key}`}
                />
              )}
            </SettingsRow>
          );
        })
      )}
    </>
  );
}

export function PlaybackSection(props: SectionProps) {
  const { settings, update } = props;
  const { t } = useTranslation('settings');
  // A phone or tablet has no double click; the row stays while the setting is on, so a choice
  // made on a computer can still be turned off here (settings are shared).
  const touchOnly = useMediaQuery(TOUCH_ONLY_QUERY);

  return (
    <SettingsSection title={t('sectionPlayback')} testId="settings-playback">
      <SettingsGroup title={t('player')}>
        <PlayerRows {...props} />
      </SettingsGroup>

      {/* settings-01: three small groups by what they act on, not one grab bag. */}
      <SettingsGroup id="live" title={t('playbackLiveGroup')}>
        <SettingsRow label={t('streamFormat')} description={t('streamFormatHint')}>
          {({ id }) => (
            <Segmented<StreamFormat>
              id={id}
              label={t('streamFormat')}
              value={settings.streamFormat}
              options={[
                { value: 'auto', label: t('streamFormatAuto') },
                { value: 'm3u8', label: t('streamFormatHls') },
                { value: 'ts', label: t('streamFormatTs') },
              ]}
              onChange={(streamFormat) => void update({ streamFormat })}
            />
          )}
        </SettingsRow>
        {/* failover: smart reconnect and live failover. */}
        <ToggleRow {...props} setting="streamReconnect" label="streamReconnect" hint="streamReconnectHint" />
        <ToggleRow {...props} setting="liveFailover" label="liveFailover" hint="liveFailoverHint" />
        <ToggleRow {...props} setting="zapBanner" label="zapBanner" hint="zapBannerHint" />
        <ToggleRow {...props} setting="fullscreenChannelPanel" label="fullscreenChannelPanel" hint="fullscreenChannelPanelHint" />
        {touchOnly && !settings.openStreamOnDoubleClick ? null : (
          <ToggleRow {...props} setting="openStreamOnDoubleClick" label="doubleClick" hint="doubleClickHint" />
        )}
      </SettingsGroup>

      <SettingsGroup id="episodes" title={t('playbackEpisodesGroup')}>
        <NextEpisodeRow {...props} />
        <ToggleRow {...props} setting="playerUpNextRail" label="upNextRail" hint="upNextRailHint" />
        <ToggleRow {...props} setting="vodAutoFailover" label="vodAutoFailover" hint="vodAutoFailoverHint" />
      </SettingsGroup>

      <SettingsGroup id="picture" title={t('playbackPictureGroup')}>
        <ToggleRow {...props} setting="playerAmbientMode" label="ambientMode" hint="ambientModeHint" />
      </SettingsGroup>
    </SettingsSection>
  );
}
