import { Star } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/** "★ 8.6" among a title's facts, the number bright. `rating` as formatRating writes it. */
export function RatingFact({ rating, small = false }: { rating: string; small?: boolean }) {
  const { t } = useTranslation('vod');
  return (
    <span className="inline-flex items-center gap-1.5">
      <Star aria-hidden size={small ? 12 : 14} className="fill-current text-fg" />
      <b>{rating}</b>
      <span className="sr-only">{t('ratingOutOfTen')}</span>
    </span>
  );
}
