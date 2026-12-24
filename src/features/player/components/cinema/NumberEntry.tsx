import { QueryClientProvider } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { queryClient } from '@/api/query';
import type { Channel } from '@/api/types';
import { DigitOsd } from '@/features/live/components/DigitOsd';
import { useNumberZap } from '@/features/live/page/useNumberZap';
import { useShortcut } from '@/shell/shortcuts';

import { numberSource, playChannel, usePlayerStore } from '../../store';

const tune = (channel: Channel): void => void playChannel(channel).catch(() => undefined);

function Entry({ sourceId }: { sourceId: string }) {
  const { t } = useTranslation('live');
  const number = useNumberZap({ sourceId, radio: false, play: tune });
  useShortcut(
    'digit',
    (e) => {
      if (!e.ctrlKey && !e.metaKey && !e.altKey) number.digit(e.key);
    },
    // Over the page's own digits: a guide or a tab that nobody sees must not move under the picture.
    { description: t('shortcutDigits'), area: t('shortcutArea'), priority: 1 },
  );
  return <DigitOsd state={number.readout} />;
}

/** A channel's number, typed while a channel has the whole window: it tunes there, whatever page is underneath. */
export function NumberEntry() {
  const sourceId = usePlayerStore(numberSource);
  if (!sourceId) return null;
  return (
    <QueryClientProvider client={queryClient}>
      <Entry sourceId={sourceId} />
    </QueryClientProvider>
  );
}
