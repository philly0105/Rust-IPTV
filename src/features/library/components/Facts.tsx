import { Fragment, type ReactNode } from 'react';

/** Short facts in one line ("Movie · 2024 · Added 3 days ago"), each in its own writing direction. Empty ones are left out. */
export function Facts({ parts }: { parts: readonly ReactNode[] }) {
  return parts
    .filter((part) => part !== undefined && part !== null && part !== false && part !== '')
    .map((part, i) => (
      <Fragment key={i}>
        {i > 0 && ' · '}
        <bdi>{part}</bdi>
      </Fragment>
    ));
}
