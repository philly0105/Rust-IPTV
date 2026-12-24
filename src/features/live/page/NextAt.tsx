import type { TFunction } from 'i18next';

import type { EpgProgram } from '@/api/types';
import { cn } from '@/ui';

import { formatClock, ms } from '../lib/epgTime';

const TITLE = '\u0000';

export interface NextAtProps {
  t: TFunction<'live'>;
  language: string;
  programme: EpgProgram;
  className?: string;
  titleClassName?: string;
  'data-testid'?: string;
}

/**
 * "Next at 21:00: The film", on one line. The title is a box of its own wherever the language puts it:
 * where there is no room for all of it, it loses its end, whichever way it reads.
 */
export function NextAt({ t, language, programme, className, titleClassName, ...rest }: NextAtProps) {
  const [before, after] = t('player:nextAt', { time: formatClock(ms(programme.start), language), title: TITLE }).split(TITLE);
  return (
    <span title={programme.title} className={cn('flex min-w-0', className)} {...rest}>
      {before && <span className="shrink-0 whitespace-pre">{before}</span>}
      <span dir="auto" className={cn('truncate', titleClassName)}>
        {programme.title}
      </span>
      {after && <span className="shrink-0 whitespace-pre">{after}</span>}
    </span>
  );
}
