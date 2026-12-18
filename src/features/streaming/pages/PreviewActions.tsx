/**
 * The actions in an expanded card's preview panel: Play or Resume (a movie) or Episodes (a
 * series), My List, and More info. Play is the primary action; the other two show only an icon
 * and carry `data-icon-only` (My List through the kit's DOM pass).
 */

import { Info } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { MyListButton } from '@/features/mylist/components/MyListButton';

import type { TitleView } from '../kit/content';
import { viewMyListTarget } from '../kit/content';
import { serviceTitlePath } from '../nav';
import { PlayAction } from './Banner';
import { useServiceId } from './shared';

export function PreviewActions({ view }: { view: TitleView }) {
  const { t } = useTranslation('streaming');
  const service = useServiceId();
  const href = serviceTitlePath(service, view.ref) ?? '';
  return (
    <>
      <PlayAction view={view} href={href} />
      <MyListButton {...viewMyListTarget(view)} variant="round" size="sm" />
      <Link
        to={href}
        aria-label={t('moreInfo')}
        title={t('moreInfo')}
        className="inline-flex size-9 items-center justify-center rounded-full border border-edge bg-surface-2 text-fg hover:bg-surface-3"
        data-svc="action"
        data-variant="secondary"
        data-icon-only="true"
      >
        <Info aria-hidden size={18} />
      </Link>
    </>
  );
}
