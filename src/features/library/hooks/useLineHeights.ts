import { useRowHeight } from '@/ui/scale';

import { LINE_HEIGHT, LINE_SPACING } from '../components/SavedLine';

/** A heading's one line of text at 100 %: the part of its row that is not room around it. */
const HEADING_TEXT = 24;

/** The heights of a list of lines (SavedLine) under headings, at the UI scale and density. The first heading needs no room above it. */
export function useLineHeights(): (kind: 'first' | 'heading' | 'line') => number {
  const line = useRowHeight(LINE_HEIGHT, LINE_SPACING);
  const heading = useRowHeight(60, 60 - HEADING_TEXT);
  const first = useRowHeight(44, 44 - HEADING_TEXT);
  return (kind) => (kind === 'line' ? line : kind === 'heading' ? heading : first);
}
