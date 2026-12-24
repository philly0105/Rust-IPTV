import { LayoutGrid, List } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { PHONE_QUERY } from '@/shell/navigation';
import { useMediaQuery } from '@/shell/useMediaQuery';
import { IconButton, SegmentedControl } from '@/ui';

/** Saved titles as pictures side by side, or one line each. */
export type SavedView = 'grid' | 'list';

/** Pictures or lines, at the end of a page's tools. On a phone one button: it leads to the other of the two. */
export function ViewSwitch({ view, onView, testId }: { view: SavedView; onView: (view: SavedView) => void; testId?: string }) {
  const { t } = useTranslation('library');
  const phone = useMediaQuery(PHONE_QUERY);
  if (phone) {
    const other = view === 'grid' ? 'list' : 'grid';
    return (
      <IconButton
        variant="secondary"
        className="shrink-0"
        label={t(other === 'list' ? 'viewList' : 'viewGrid')}
        icon={other === 'list' ? <List aria-hidden size={18} /> : <LayoutGrid aria-hidden size={18} />}
        onClick={() => onView(other)}
        data-testid={testId}
      />
    );
  }
  return (
    <SegmentedControl<SavedView>
      label={t('viewLabel')}
      value={view}
      onChange={onView}
      className="shrink-0"
      itemClassName="px-2.5"
      testId={testId}
      options={[
        { value: 'grid', label: t('viewGrid'), content: <LayoutGrid aria-hidden size={16} /> },
        { value: 'list', label: t('viewList'), content: <List aria-hidden size={16} /> },
      ]}
    />
  );
}
