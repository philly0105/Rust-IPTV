/** The end of the page: where its games come from, and whether Home shows them as well. */

import { useTranslation } from 'react-i18next';

import { Toggle } from '../deps';
import { setPref, usePref } from '../hooks/usePrefs';

export function PageFoot() {
  const { t } = useTranslation('sports');
  const onHome = usePref('onHome');
  return (
    <div className="mt-auto flex flex-col gap-x-14 gap-y-5 border-t border-divider pt-6 lg:flex-row lg:items-start lg:justify-between" data-testid="sports-foot">
      <Toggle checked={onHome} onChange={(on) => setPref('onHome', on)} label={t('onHome')} description={t('onHomeHint')} className="max-w-140 flex-1" />
      <p className="max-w-110 text-body-sm text-fg-muted">{t(onHome ? 'fromEspnHome' : 'fromEspn')}</p>
    </div>
  );
}
