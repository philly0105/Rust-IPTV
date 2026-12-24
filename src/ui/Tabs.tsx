import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { ChipRow, chipFadePx } from './ChipRow';
import { cn } from './cn';
import { chipClass } from './Misc';
import { SEGMENT_TRACK, segmentClass } from './Segmented';

export { hiddenTabEdges } from './ChipRow';

export interface TabItem {
  id: string;
  label: ReactNode;
  /** Optional count or badge after the label. */
  badge?: ReactNode;
  disabled?: boolean;
}

export interface TabsProps {
  items: TabItem[];
  value: string;
  onChange: (id: string) => void;
  /** Accessible name of the tab list. */
  label?: string;
  className?: string;
  /**
   * `chips` (default) for the parts of a page and long rows (seasons, a day's dates): bare chips,
   * the chosen one pale, scrolling sideways when they do not fit. `pill` for a few short, fixed
   * choices in a toolbar: the SegmentedControl look.
   */
  variant?: 'chips' | 'pill';
  /**
   * When set, the selected tab gets aria-controls=`${panelIdPrefix}-${id}`; render
   * its panel with `tabPanelProps(panelIdPrefix, id)`. Only the selected tab's panel
   * is in the DOM, so the others point at nothing.
   */
  panelIdPrefix?: string;
  /**
   * With `chips`: more of them that are no tabs (the switch of a filter), behind the tabs. They scroll
   * along, so a narrow window has one row of chips.
   */
  after?: ReactNode;
}

/**
 * WAI-ARIA tabs with roving focus: ArrowLeft/Right, Home, End move focus and
 * activate (automatic activation). Up and Down are left to the page: they lead
 * out of the row, to what is above and below it.
 */
export function Tabs({ items, value, onChange, label, className, variant = 'chips', panelIdPrefix, after }: TabsProps) {
  const autoId = useId();
  const prefix = panelIdPrefix ?? autoId;
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const enabled = items.filter((i) => !i.disabled);
  const [list, setList] = useState<HTMLDivElement | null>(null);

  // Keep the selected tab whole and clear of the fades (a click on a cut tab, arrow keys, opening on a later tab).
  useLayoutEffect(() => {
    const tab = refs.current.get(value);
    if (!list || !tab) return;
    const reveal = () => {
      if (list.scrollWidth - list.clientWidth <= 1) return;
      const box = list.getBoundingClientRect();
      const r = tab.getBoundingClientRect();
      if (box.width <= 0) return;
      const fade = chipFadePx(list);
      if (r.left < box.left + fade) list.scrollLeft -= box.left + fade - r.left;
      else if (r.right > box.right - fade) list.scrollLeft += r.right - (box.right - fade);
    };
    // P2-RAILS-5: from a one-shot observer, whose callback comes after the browser's layout and
    // before paint, so the tab is in view in the first frame and the commit reads no layout.
    if (typeof ResizeObserver === 'undefined') return reveal();
    const ro = new ResizeObserver(() => {
      ro.disconnect();
      reveal();
    });
    ro.observe(list);
    return () => ro.disconnect();
  }, [list, value]);

  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const idx = enabled.findIndex((i) => i.id === value);
    // Arrow keys follow the screen: in RTL the tab row is mirrored, so ArrowLeft moves forward.
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    const forward = (idx + 1) % enabled.length;
    // When the value is not an enabled tab (idx -1), back wraps to the last tab, not the one before it.
    const back = idx < 0 ? enabled.length - 1 : (idx - 1 + enabled.length) % enabled.length;
    let next = -1;
    switch (e.key) {
      case 'ArrowRight':
        next = rtl ? back : forward;
        break;
      case 'ArrowLeft':
        next = rtl ? forward : back;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = enabled.length - 1;
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
    const item = enabled[next];
    if (!item) return;
    onChange(item.id);
    refs.current.get(item.id)?.focus();
  };

  const tabs = items.map((item) => {
    const selected = item.id === value;
    return (
      <button
        key={item.id}
        ref={(el) => {
          if (el) refs.current.set(item.id, el);
          else refs.current.delete(item.id);
        }}
        type="button"
        role="tab"
        id={`${prefix}-tab-${item.id}`}
        aria-selected={selected}
        aria-controls={panelIdPrefix && selected ? `${prefix}-${item.id}` : undefined}
        tabIndex={selected ? 0 : -1}
        disabled={item.disabled}
        onClick={() => onChange(item.id)}
        className={
          variant === 'chips'
            ? chipClass(selected)
            : // On touch the track grows to 44 px (SEGMENT_TRACK) and the tab fills it.
              cn(segmentClass(selected), 'shrink-0 whitespace-nowrap pointer-coarse:self-stretch')
        }
      >
        {item.label}
        {item.badge !== undefined && <span className="tabular text-caption font-normal text-fg-subtle">{item.badge}</span>}
      </button>
    );
  });
  const listProps = { role: 'tablist', 'aria-label': label, 'aria-orientation': 'horizontal' as const, onKeyDown: move };
  if (variant === 'chips') {
    if (after) {
      return (
        <ChipRow ref={setList} wrapperClassName={className}>
          <div className="flex shrink-0 items-center gap-1.5" {...listProps}>
            {tabs}
          </div>
          {after}
        </ChipRow>
      );
    }
    return (
      <ChipRow ref={setList} wrapperClassName={className} {...listProps}>
        {tabs}
      </ChipRow>
    );
  }
  return (
    <div ref={setList} className={cn('max-w-full items-center overflow-x-auto scrollbar-none', SEGMENT_TRACK.default, className)} {...listProps}>
      {tabs}
    </div>
  );
}

/** Props for a tab panel paired with `<Tabs panelIdPrefix>`. */
export function tabPanelProps(panelIdPrefix: string, id: string) {
  return {
    role: 'tabpanel' as const,
    id: `${panelIdPrefix}-${id}`,
    'aria-labelledby': `${panelIdPrefix}-tab-${id}`,
    tabIndex: 0,
  };
}
