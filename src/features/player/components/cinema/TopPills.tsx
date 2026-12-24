import { ChevronLeft, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useInRouterContext, useNavigate } from 'react-router';

import { TOUCH_BAND } from '@/ui/Button';
import { Tooltip } from '@/ui/Tooltip';

import { cn } from '../../cn';
import { pressKeepsFocus } from '../../format';
import { usePlayerStore } from '../../store';
import { leaveFullWindow } from '../../windowHistory';

const PART = cn('inline-flex h-full items-center gap-2 rounded-control px-4.5 text-ui font-medium text-fg-muted hover:bg-white/10 hover:text-fg active:bg-white/16 motion-safe:transition-colors', TOUCH_BAND);

/** To a page of the app, with what plays going on in the strip along its foot. */
function Pages() {
  const { t } = useTranslation('shell');
  const navigate = useNavigate();
  const goTo = (path: string) => (): void => void leaveFullWindow().then(() => navigate(path));
  return (
    <nav aria-label={t('mainNavigation')} className="cine-ctl flex h-13 items-center rounded-control p-1.25">
      <button type="button" data-ctl="guide" onMouseDown={pressKeepsFocus} onClick={goTo('/epg')} className={PART}>
        {t('tabGuide')}
      </button>
      <button type="button" data-ctl="search" onMouseDown={pressKeepsFocus} onClick={goTo('/search')} className={PART}>
        <Search size={18} strokeWidth={2.25} aria-hidden />
        {t('navSearch')}
      </button>
    </nav>
  );
}

/** Over the top of the picture: back to the page underneath, and the two places one leaves a picture for. */
export function TopPills({ className }: { className?: string }) {
  const { t } = useTranslation('player');
  const filled = usePlayerStore((s) => s.isWindowFilled);
  const inRouter = useInRouterContext();
  return (
    <div className={cn('flex justify-center gap-2.5', className)}>
      <Tooltip content={filled ? t('exitWindowFill') : t('exitFullscreen')} shortcut="Escape">
        <button
          type="button"
          data-ctl="leave"
          aria-keyshortcuts="Escape"
          onMouseDown={pressKeepsFocus}
          onClick={() => void leaveFullWindow()}
          className="cine-ctl inline-flex h-13 items-center gap-2.5 rounded-control ps-4.5 pe-5.5 text-ui font-semibold text-fg"
        >
          <ChevronLeft size={20} strokeWidth={2.25} className="rtl:rotate-180" aria-hidden />
          {t('back')}
        </button>
      </Tooltip>
      {inRouter && <Pages />}
    </div>
  );
}
