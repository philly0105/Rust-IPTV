import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { cn, SectionHeader, TEXT_LINK, TOUCH_BAND } from '@/ui';

export interface DetailFact {
  label: string;
  value: ReactNode;
}

/** A fact that leads somewhere: as high as a mouse and a finger need it, in a line that stays as it is. */
export const FACT_LINK = cn(TEXT_LINK, '-my-0.75 inline-block py-0.75 text-start', TOUCH_BAND);

/**
 * What else is known about a title, as a quiet list at the end of its page (VL-detail-empty-no-tmdb):
 * who made it, its group, its source, when it was added, the file. All of it can come from the provider,
 * so there is something here with TMDB off, the default. Empty facts drop out; the section goes when
 * none is left.
 */
export function AboutSection({ facts, action }: { facts: DetailFact[]; /** At the end of the heading row (a link to the title's catalogue page). */ action?: ReactNode }) {
  const { t } = useTranslation('shell');
  const headingId = useId();
  const shown = facts.filter((f) => f.value !== undefined && f.value !== null && f.value !== '' && f.value !== false);
  if (shown.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className="min-w-0" data-testid="vod-about">
      <SectionHeader id={headingId} title={t('details')} action={action} className="mb-1.5" />
      <dl className="grid gap-x-10">
        {shown.map((f) => (
          <div key={f.label} className="grid grid-cols-[minmax(6.5rem,8rem)_minmax(0,1fr)] gap-4 py-1.75 text-ui">
            <dt className="text-fg-subtle">{f.label}</dt>
            <dd dir="auto" className="min-w-0 text-match-parent break-words text-fg">
              {f.value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
