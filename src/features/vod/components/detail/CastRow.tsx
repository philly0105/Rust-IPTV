import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import type { Person } from '@/api/types';
import { SectionHeader, TINT, cn, initialsOf, tintVars, useImageChain } from '@/ui';

/** How many are shown at first, and the most there are: a film's list runs to dozens, and past these are extras. */
const FIRST = 8;
const MAX_CAST = 24;

/**
 * The people in it, two or three beside each other: portrait, name and part. With `links` (TMDB on) the
 * ones it knows open their own page; with TMDB off that page would only say so, and a name is no dead
 * end. A provider's own list has names alone, and no row of empty circles for them.
 */
export function CastRow({ cast, sourceId, links = true }: { cast: Person[]; sourceId: string; links?: boolean }) {
  const { t } = useTranslation('vod');
  const [all, setAll] = useState(false);
  const headingId = useId();
  const people = cast.slice(0, all ? MAX_CAST : FIRST);
  const pictures = cast.some((p) => p.profileUrl);
  return (
    <section aria-labelledby={headingId} className="min-w-0" data-testid="vod-cast">
      <SectionHeader id={headingId} title={t('cast')} className="mb-1.5" />
      <ul className="-mx-3 grid grid-cols-[repeat(auto-fill,minmax(min(15rem,100%),1fr))]">
        {people.map((p, i) => {
          const body = (
            <>
              {pictures && <Portrait person={p} />}
              <span className="grid min-w-0">
                <span dir="auto" className="truncate text-match-parent text-ui font-semibold text-fg">
                  {p.name}
                </span>
                {p.role && (
                  <span dir="auto" className="truncate text-match-parent text-body-sm text-fg-muted">
                    {p.role}
                  </span>
                )}
              </span>
            </>
          );
          const row = 'flex min-h-11 min-w-0 items-center gap-3 rounded-[0.875rem] px-3 py-2';
          return (
            <li key={`${p.id ?? 'n'}-${p.name}-${i}`} className="min-w-0">
              {links && p.id !== undefined ? (
                <Link to={`/s/${encodeURIComponent(sourceId)}/actor/${p.id}`} className={cn(row, 'hover:bg-hover active:bg-pressed motion-safe:transition-colors')}>
                  {body}
                </Link>
              ) : (
                <span className={row}>{body}</span>
              )}
            </li>
          );
        })}
      </ul>
      {cast.length > FIRST && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          className="mt-1 rounded-sm text-ui font-semibold text-fg-muted underline-offset-4 hover:text-fg hover:underline pointer-coarse:py-2.5"
          data-testid="vod-cast-more"
        >
          {all ? t('showLess') : t('showMore')}
        </button>
      )}
    </section>
  );
}

/** A person's picture, round, through the image cache; their initials when there is none or it does not load. */
function Portrait({ person }: { person: Person }) {
  const image = useImageChain([person.profileUrl]);
  return image.url ? (
    <img
      key={image.url}
      src={image.url}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      referrerPolicy="no-referrer"
      onError={image.onError}
      className="size-11 shrink-0 rounded-full bg-surface-2 object-cover object-top"
    />
  ) : (
    <span aria-hidden className={cn(TINT, 'grid size-11 shrink-0 place-items-center rounded-full text-body-sm font-semibold')} style={tintVars(person.name)}>
      {initialsOf(person.name)}
    </span>
  );
}
