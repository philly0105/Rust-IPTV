import { useTranslation } from 'react-i18next';

import { HeroText } from '@/shell/Hero';
import { cn, TOUCH_BAND } from '@/ui';

import { useClamped } from '../../hooks/useClamped';

export interface StoryProps {
  text: string;
  /** The lines it starts with, as a `line-clamp-*` class (default two). */
  lines?: string;
  /** Letters that fit those lines, near enough until the browser has laid them out. */
  letters?: number;
}

/** A film's story or a person's life under the name over a picture: its first lines, the rest one press away. */
export function Story({ text, lines, letters = 130 }: StoryProps) {
  const { t } = useTranslation('vod');
  const story = useClamped(text, letters);
  return (
    <div className="flex max-w-[40rem] items-end gap-3 max-sm:flex-col max-sm:items-start max-sm:gap-0">
      <HeroText ref={story.ref} className={cn('min-w-0', story.open ? 'line-clamp-none whitespace-pre-line' : lines)}>
        {text}
      </HeroText>
      {story.cut && (
        <button
          type="button"
          aria-expanded={story.open}
          onClick={story.toggle}
          className={cn('shrink-0 rounded-sm text-[1.0625rem] leading-normal font-semibold text-white underline-offset-4 hover:underline pointer-coarse:py-1.5', TOUCH_BAND)}
          data-testid="vod-story-more"
        >
          {story.open ? t('showLess') : t('showMore')}
        </button>
      )}
    </div>
  );
}
