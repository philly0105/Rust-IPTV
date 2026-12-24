import { EyeOff } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { HiddenChannelsDialog, useHiddenChannelCount } from '@/features/channeledit';
import { intlLocale, numberFormat } from '@/lib/intl';
import { Button } from '@/ui';

/**
 * "Hidden channels 3", in the Groups panel: opens the source's hidden channels and stations. Only
 * there while the source has any.
 */
export function HiddenChannelsButton({ sourceId }: { sourceId: string }) {
  const { t, i18n } = useTranslation('channels');
  const count = useHiddenChannelCount(sourceId);
  const [open, setOpen] = useState(false);
  return (
    <>
      {count ? (
        <Button size="sm" variant="ghost" icon={<EyeOff aria-hidden size={16} />} onClick={() => setOpen(true)} aria-haspopup="dialog" data-testid="hidden-channels-button">
          {t('hiddenTitle')}
          <span className="font-normal text-fg-subtle tabular">{numberFormat(intlLocale(i18n.language)).format(count)}</span>
        </Button>
      ) : null}
      <HiddenChannelsDialog sourceId={sourceId} open={open} onOpenChange={setOpen} />
    </>
  );
}
