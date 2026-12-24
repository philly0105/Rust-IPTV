import { CalendarRange, Clapperboard, Layers, Search, Tv, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import type { Source } from '@/api/types';

import { sourceHomePath } from '../railLinks';

/** A tile of the quiet state: an icon, what it opens, and a line on what is there. */
interface StartTile {
  id: string;
  to: string;
  icon: LucideIcon;
  title: string;
  hint: string;
}

/**
 * Home with sources but nothing on it yet: a source still importing, a playlist of movies with
 * no dates, every rail switched off. It says what will fill the page and offers three ways in
 * rather than one button: the most used source's own home (a VOD-only account opens on its
 * movies, SH-quiet-live-path), the TV guide when there are channels, and search.
 */
export function GetStarted({ source, hasLive }: { source: Source | undefined; hasLive: boolean }) {
  const { t } = useTranslation('shell');
  const live = !source || source.channelCount > 0;
  const tiles: StartTile[] = [
    {
      id: 'browse',
      to: source ? sourceHomePath(source) : '/sources',
      icon: live ? Tv : source.movieCount > 0 ? Clapperboard : Layers,
      title: live ? t('browseLive') : source.movieCount > 0 ? t('browseMovies') : t('browseSeries'),
      hint: source?.name ?? t('manageSources'),
    },
    ...(hasLive ? [{ id: 'guide', to: '/epg', icon: CalendarRange, title: t('navGuide'), hint: t('getStartedGuideHint') }] : []),
    { id: 'search', to: '/search', icon: Search, title: t('navSearch'), hint: t('getStartedSearchHint') },
  ];
  return (
    <section aria-labelledby="dashboard-quiet-title" className="flex flex-col gap-5 px-(--page-gutter)" data-testid="dashboard-quiet">
      <div className="flex flex-col gap-1">
        <h2 id="dashboard-quiet-title" className="text-title text-fg">
          {t('dashboardQuietTitle')}
        </h2>
        <p className="max-w-[40rem] text-ui text-fg-muted">{t('dashboardQuietBody')}</p>
      </div>
      <ul className="grid max-w-5xl gap-3 sm:grid-cols-3">
        {tiles.map(({ id, to, icon: Icon, title, hint }) => (
          <li key={id} className="min-w-0">
            <Link
              to={to}
              data-start-tile={id}
              className="group flex h-full items-center gap-3.5 rounded-xl bg-surface p-4 hover:bg-hover active:bg-pressed motion-safe:transition-colors"
            >
              <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-hover text-fg group-hover:bg-active">
                <Icon size={18} />
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-ui font-semibold text-fg">{title}</span>
                <span dir="auto" title={hint} className="truncate text-match-parent text-body-sm text-fg-muted">
                  {hint}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
