import { Heart, History, ListTree, Lock, Radio, Tv } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { rpc } from '@/api/transport';
import { requestPin } from '@/features/parental/gate';
import { applyStatus } from '@/features/parental/status';
import { isRunningPhase, progressFraction, useImportProgressFeed, useSourceProgress } from '@/features/sources/lib/progress';
import { intlLocale, numberFormat } from '@/lib/intl';
import { KEEP_SCROLL } from '@/shell/scrollMemory';
import { Button, EmptyState, ProgressBar, buttonClass } from '@/ui';

import { QualityEmptyState, type LiveQuality } from '../components/QualityFilterButton';

/** Why there is no channel to list. */
export type EmptyReason =
  /** The quality filter leaves none. */
  | 'quality'
  | 'favorites'
  | 'recent'
  /** The address names a group that is hidden, or that the provider dropped. */
  | 'groupGone'
  | 'group'
  | 'allHidden'
  /** The lock keeps the source's groups out of the lists. */
  | 'locked'
  | 'source';

export interface EmptyListProps {
  reason: EmptyReason;
  sourceId: string;
  radio: boolean;
  /** All channels. */
  allHref: string;
  quality: LiveQuality;
  onManage(): void;
}

/** In the place of a list that has nothing in it: why, and the one thing to do about it. */
export function EmptyList({ reason, sourceId, radio, allHref, quality, onManage }: EmptyListProps) {
  const { t } = useTranslation('live');
  const all = (main: boolean) => (
    <Link to={allHref} state={KEEP_SCROLL} className={buttonClass(main ? 'primary' : 'secondary')}>
      {t(radio ? 'allStations' : 'allChannels')}
    </Link>
  );
  const state = (icon: ReactNode, title: string, description: string | undefined, action: ReactNode) => <EmptyState icon={icon} title={title} description={description} action={action} />;
  switch (reason) {
    case 'quality':
      return <QualityEmptyState quality={quality} />;
    case 'favorites':
      return state(<Heart size={24} />, t(radio ? 'favoritesEmptyStations' : 'favoritesEmpty'), t('favoritesEmptyHint'), all(false));
    case 'recent':
      return state(<History size={24} />, t(radio ? 'recentEmptyStations' : 'recentEmpty'), t(radio ? 'recentEmptyHintStations' : 'recentEmptyHint'), all(false));
    case 'groupGone':
      return state(
        <ListTree size={24} />,
        t('groupGone'),
        t('groupGoneHint'),
        <>
          {all(true)}
          <Button variant="ghost" onClick={onManage}>
            {t('manageCategoriesEllipsis')}
          </Button>
        </>,
      );
    case 'group':
      return state(<ListTree size={24} />, t('emptyGroup'), undefined, all(false));
    case 'allHidden':
      return state(
        <ListTree size={24} />,
        t('allGroupsHidden'),
        undefined,
        <Button variant="primary" onClick={onManage}>
          {t('showGroups')}
        </Button>,
      );
    case 'locked':
      return state(
        <Lock size={24} />,
        t(radio ? 'parentalHiddenStations' : 'parentalHiddenChannels'),
        t('parentalHiddenHint'),
        <Button
          variant="primary"
          icon={<Lock aria-hidden size={16} />}
          onClick={() =>
            void requestPin({
              title: t('parentalUnlockTitle'),
              description: t('parentalUnlockBody'),
              confirmLabel: t('parentalUnlock'),
              submit: async (pin) => {
                applyStatus(await rpc('parental.unlock', { pin }));
              },
            })
          }
          data-testid="live-parental-unlock"
        >
          {t('parentalUnlock')}
        </Button>,
      );
    case 'source':
      return <EmptySource sourceId={sourceId} radio={radio} />;
  }
}

/** The source has none, or none yet: a new one is still being read. */
function EmptySource({ sourceId, radio }: { sourceId: string; radio: boolean }) {
  const { t, i18n } = useTranslation(['live', 'shell']);
  useImportProgressFeed();
  const progress = useSourceProgress(sourceId);
  const icon = radio ? <Radio size={24} /> : <Tv size={24} />;
  if (progress && isRunningPhase(progress.phase)) {
    const { phase } = progress;
    const part = progressFraction(progress);
    const step = phase === 'fetching' || phase === 'parsing' || phase === 'saving' ? t(`shell:importPhase_${phase}`) : t('shell:sourceCardImporting');
    return (
      <EmptyState
        icon={icon}
        title={t('sourceLoading')}
        description={part === undefined ? step : `${step} · ${numberFormat(intlLocale(i18n.language), { style: 'percent' }).format(part)}`}
        action={<ProgressBar value={(part ?? 0) * 100} indeterminate={part === undefined} aria-label={step} className="w-56" />}
      />
    );
  }
  return (
    <EmptyState
      icon={icon}
      title={t(radio ? 'noStations' : 'noChannels')}
      description={t('noChannelsHint')}
      action={
        <Link to="/sources" className={buttonClass('primary')}>
          {t('openSources')}
        </Link>
      }
    />
  );
}
