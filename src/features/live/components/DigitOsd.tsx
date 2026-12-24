import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { portalContainer } from '@/ui/portal';

export type ZapFeedback = { kind: 'typing'; digits: string } | { kind: 'missing'; number: number };

/**
 * On-screen channel number: what you typed, or that no channel has it. A number that tunes says
 * nothing more here, since the zap banner names the channel. While it shows, the page puts away
 * a zap banner left from the last zap (useNumberZap), so the two never cover each other. It stands
 * in the window's corner, over the player too: numbers are typed while a channel plays.
 */
export function DigitOsd({ state }: { state: ZapFeedback | null }) {
  const { t } = useTranslation('live');
  if (!state) return null;
  return createPortal(
    <div
      role="status"
      aria-live="assertive"
      data-testid="digit-osd"
      // Cut out of mpv's own picture, which lies over the page.
      data-mpv-overlay=""
      // The floating boxes' look: this and the banner that follows it come to the same corner.
      className="pointer-events-none fixed top-[calc(var(--top-bar)+0.5rem)] end-(--page-gutter) z-[70] flex min-w-28 flex-col items-end rounded-xl bg-deep px-5 py-3.5 text-fg shadow-2"
    >
      {state.kind === 'typing' ? (
        <>
          <span className="text-page tabular">{state.digits}</span>
          <span className="mt-0.5 text-body-sm text-fg-muted">{t('channelNumber')}</span>
        </>
      ) : (
        <>
          <span className="text-page text-fg-subtle tabular line-through">{state.number}</span>
          <span className="mt-0.5 text-body-sm">{t('noChannelNumber', { number: state.number })}</span>
        </>
      )}
    </div>,
    portalContainer(),
  );
}
