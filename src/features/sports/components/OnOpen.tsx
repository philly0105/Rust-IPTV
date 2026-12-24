import { Fragment, useState, type ReactNode } from 'react';

/**
 * What a dialog holds: made when it opens, so it starts fresh every time, and kept until the next time, so it
 * is still there while the dialog leaves the screen.
 */
export function OnOpen({ open, children }: { open: boolean; children: ReactNode }) {
  const [at, setAt] = useState({ open: false, times: 0 });
  if (at.open !== open) setAt({ open, times: at.times + (open ? 1 : 0) });
  return at.times > 0 ? <Fragment key={at.times}>{children}</Fragment> : null;
}
