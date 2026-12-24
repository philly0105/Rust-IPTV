import type { ItemRef } from '@/api/types';
import { Shot } from '@/shell/Ident';
import { useScaledPx } from '@/ui';
import { ROW_PICTURE } from '@/ui/rows';

import { useChannelLogo } from '../hooks/useChannelLogo';

/** ROW_PICTURE's width on the 15 px root. */
const STILL_PX = 112;

/** The picture of a line about what a channel aired or will air: the channel's own card. */
export function ChannelShot({ name, channel }: { name: string; channel: ItemRef | undefined }) {
  const logo = useChannelLogo(channel);
  const width = useScaledPx(STILL_PX);
  return <Shot name={name} logo={logo} sourceId={channel?.sourceId} width={width} className={ROW_PICTURE} />;
}
