import { useTranslation } from 'react-i18next';

import { BrandMark } from '@/ui';

/** The app's sign: the mark in the colour of the text and, where there is room, its name. */
export function Wordmark({ words = true }: { words?: boolean }) {
  const { t } = useTranslation('shell');
  return (
    <>
      <BrandMark size="1.75rem" variant="mono" className="shrink-0" />
      {words && <span className="ms-2.5 text-title-sm whitespace-nowrap">{t('appName')}</span>}
    </>
  );
}
