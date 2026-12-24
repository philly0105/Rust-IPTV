import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { ItemRef } from '@/api/types';
import type { RpcError } from '@/api/transport';
import { ErrorState } from '@/ui';

import { SourceMissing, TitleGone, isSourceMissing } from '../SourceMissing';
import { ParentalLocked, type OpenGateState } from './ParentalLocked';
import { TitleHeroSkeleton } from './TitleHero';

interface Asked {
  isError: boolean;
  error: RpcError | null;
  refetch(): unknown;
}

export interface ClosedTitleProps {
  itemRef: ItemRef;
  gate: { state: OpenGateState; retry(): void };
  source: Asked;
  detail: Asked;
  /** It failed, and may still turn out to be of the other kind (a series' id under a film's address). */
  probing: boolean;
  /** The title's name once it is known, for the PIN's question, and its group for the check. */
  title: string | undefined;
  categoryId: string | undefined;
  /** What the page is called until its title shows: the name of the section. */
  heading: string;
  /** Where Back leads from a page that was opened cold. */
  backHref: string;
  testId: string;
}

/** Whether a title's page has something else to say than its title (ClosedTitle). */
export function isClosed({ gate, source, detail, probing }: Pick<ClosedTitleProps, 'gate' | 'source' | 'detail' | 'probing'>, ready: boolean): boolean {
  return gate.state !== 'open' || source.isError || (detail.isError && !probing) || !ready;
}

/**
 * A title's page while there is no title to show: its lock is being checked or it is locked, its source
 * or the title itself is gone, the provider did not answer, or it is still on its way.
 */
export function ClosedTitle({ itemRef, gate, source, detail, probing, title, categoryId, heading, backHref, testId }: ClosedTitleProps) {
  const { t } = useTranslation('vod');
  const failed = source.isError || (detail.isError && !probing);
  let body: ReactNode;
  if (gate.state === 'locked' || gate.state === 'failed') {
    body = <ParentalLocked itemRef={itemRef} categoryId={categoryId} title={title} failed={gate.state === 'failed'} onRetry={gate.retry} fallbackHref={backHref} />;
  } else if (gate.state === 'checking' || !failed) {
    body = <TitleHeroSkeleton />;
  } else if (source.isError && isSourceMissing(source.error)) {
    body = <SourceMissing />;
  } else if (!source.isError && detail.error?.code === 'not_found') {
    body = <TitleGone itemRef={itemRef} />;
  } else {
    body = (
      <ErrorState
        error={source.error ?? detail.error}
        title={t('titleLoadFailed')}
        onRetry={() => {
          void source.refetch();
          void detail.refetch();
        }}
      />
    );
  }
  return (
    <div className="relative isolate flex min-w-0 flex-1 flex-col *:last:flex-1" data-testid={testId}>
      <h1 className="sr-only">{heading}</h1>
      {body}
    </div>
  );
}
