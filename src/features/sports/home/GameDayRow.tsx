/**
 * Today's games on Home, for those who switched them on at the foot of Game Day. Off, which it is until then,
 * Home loads none of it and asks ESPN for nothing.
 */

import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';

import { DashboardRail } from '@/shell/dashboard/DashboardRail';

import { usePref } from '../hooks/usePrefs';
import { GAME_ROW } from './row';

const HomeGames = lazy(() => import('./HomeGames').then((m) => ({ default: m.HomeGames })));

export function GameDayRow() {
  const { t } = useTranslation('sports');
  const on = usePref('onHome');
  if (!on) return null;
  return (
    // Its place while the row's own code comes, which then keeps it until the games are there.
    <Suspense fallback={<DashboardRail {...GAME_ROW} title={t('title')} items={undefined} getKey={String} renderCard={() => null} loading />}>
      <HomeGames />
    </Suspense>
  );
}
