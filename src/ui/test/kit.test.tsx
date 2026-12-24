// The component kit of the SaaS polish pass: the form
// controls every feature shares (DS-DUPLICATE-CONTROLS), tooltips instead of native titles
// (DS-TOOLTIP-UNUSED), the page scaffold, LivePill and MetaLine, overlay exits
// (DS-MOTION-EXIT) and touch sizes (DS-TOUCH-TARGETS).
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Check, House } from 'lucide-react';
import { useState } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import '@/i18n';

import {
  BackButton,
  Checkbox,
  Dialog,
  FilterChip,
  IconButton,
  Input,
  LivePill,
  MENU_SHEET_QUERY,
  Menu,
  MetaLine,
  Page,
  PageHeader,
  RadioGroup,
  SEE_ALL_LINK,
  SearchInput,
  SectionHeader,
  SegmentedControl,
  Select,
  SourceMonogram,
  Switch,
  Tabs,
  Toggle,
  Tooltip,
  buttonClass,
  fieldClass,
  useTooltip,
} from '..';
import { TOUCH_BAND } from '../Button';
import { SWITCH_TONES } from '../Field';
import { MENU_BOX } from '../Menu';
import { chipClass } from '../Misc';
import { Poster } from '../Poster';
import { TINT, hueOf, nameHue, tintFill, tintOf } from '../tint';
import { mergeShownToasts, type ToastRecord } from '../Toast';
import { TOOLTIP_CLOSE_MS } from '../Tooltip';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Switch', () => {
  it('is one switch: role, state, a knob in the state’s own tone that slides (mirrored in RTL), pale with a tick when on', () => {
    function Host() {
      const [on, setOn] = useState(false);
      return <Switch aria-label="Auto refresh" checked={on} onCheckedChange={setOn} />;
    }
    render(<Host />);
    const sw = screen.getByRole('switch', { name: 'Auto refresh' });
    const knob = () => sw.querySelector<HTMLElement>('[data-switch-knob]')!;
    const classes = (el: HTMLElement) => el.className.split(/\s+/);
    expect(sw.getAttribute('aria-checked')).toBe('false');
    // The classes contrast.test checks (SWITCH_TONES) are the ones drawn.
    expect(classes(sw)).toEqual(expect.arrayContaining(SWITCH_TONES.off.track.split(' ')));
    expect(classes(knob())).toEqual(expect.arrayContaining(SWITCH_TONES.off.knob.split(' ')));
    expect(knob().querySelector('svg')).toBeNull();
    expect(knob().className).toContain('rtl:-translate-x-0.75');
    fireEvent.click(sw);
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect(classes(sw)).toEqual(expect.arrayContaining(SWITCH_TONES.on.track.split(' ')));
    // "This is on" is the pale fill everywhere, and the tick says it without the colour.
    expect(classes(sw)).toContain('bg-pale');
    expect(classes(knob())).toEqual(expect.arrayContaining(SWITCH_TONES.on.knob.split(' ')));
    expect(knob().querySelector('svg')).not.toBeNull();
    expect(knob().className).toContain('translate-x-6.25');
    expect(knob().className).toContain('rtl:-translate-x-6.25');
  });

  it('Toggle is a labelled Switch: the label names it and a click on it toggles', () => {
    const onChange = vi.fn();
    render(<Toggle label="Delete the file too" description="It cannot be undone" checked={false} onChange={onChange} />);
    const sw = screen.getByRole('switch', { name: 'Delete the file too' });
    expect(sw.getAttribute('aria-describedby')).toBeTruthy();
    fireEvent.click(screen.getByText('Delete the file too'));
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

describe('Checkbox', () => {
  it('is a native checkbox drawn as the kit box, with a mixed state', () => {
    const onChecked = vi.fn();
    const { rerender } = render(
      <label>
        <Checkbox checked={false} onCheckedChange={onChecked} />
        Sports
      </label>,
    );
    const box = screen.getByRole('checkbox', { name: 'Sports' }) as HTMLInputElement;
    expect(box.className).toContain('appearance-none');
    expect(box.className).toContain('border-border');
    fireEvent.click(box);
    expect(onChecked).toHaveBeenCalledWith(true);
    rerender(
      <label>
        <Checkbox checked={false} indeterminate onCheckedChange={onChecked} />
        Sports
      </label>,
    );
    expect(box.indeterminate).toBe(true);
  });
});

describe('RadioGroup', () => {
  it('is a group of native radios in labelled rows; the chosen row is lit', () => {
    const onValue = vi.fn();
    render(
      <RadioGroup
        label="Player"
        value="html5"
        onValueChange={onValue}
        options={[
          { value: 'html5', label: 'Built in', description: 'Plays in the app' },
          { value: 'vlc', label: 'VLC', note: 'Not found', disabled: true },
          { value: 'mpv', label: 'mpv', testId: 'player-mpv' },
        ]}
      />,
    );
    const group = screen.getByRole('radiogroup', { name: 'Player' });
    const radios = within(group).getAllByRole('radio') as HTMLInputElement[];
    expect(radios.map((r) => r.checked)).toEqual([true, false, false]);
    expect(new Set(radios.map((r) => r.name)).size).toBe(1);
    expect(radios[1]!.disabled).toBe(true);
    expect(radios[0]!.closest('label')!.className.split(' ')).toContain('bg-active');
    expect(radios[2]!.closest('label')!.className.split(' ')).not.toContain('bg-active');
    expect(screen.getByText('Not found').className).toContain('text-warning');
    fireEvent.click(screen.getByTestId('player-mpv'));
    expect(onValue).toHaveBeenCalledWith('mpv');
  });
});

describe('SegmentedControl', () => {
  const options = [
    { value: 'a', label: 'Comfortable' },
    { value: 'b', label: 'Compact' },
    { value: 'c', label: 'Large', content: <span aria-hidden>L</span> },
  ];

  it('draws one pale thumb, moves with arrows and claims the keys', () => {
    const onChange = vi.fn();
    const outer = vi.fn();
    render(
      <div onKeyDown={outer}>
        <SegmentedControl label="Density" value="a" onChange={onChange} options={options} />
      </div>,
    );
    const chosen = screen.getByRole('radio', { name: 'Comfortable' });
    expect(chosen.className.split(' ')).toContain('on-pale');
    expect(screen.getByRole('radio', { name: 'Compact' }).className).not.toContain('on-pale');
    expect(chosen.tabIndex).toBe(0);
    expect(screen.getByRole('radio', { name: 'Compact' }).tabIndex).toBe(-1);
    fireEvent.keyDown(chosen, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith('b');
    fireEvent.keyDown(chosen, { key: 'End' });
    expect(onChange).toHaveBeenLastCalledWith('c');
    expect(outer).not.toHaveBeenCalled();
  });

  it('draws an icon beside the words, which stay the name and need no tooltip', () => {
    render(<SegmentedControl label="Layout" value="a" onChange={() => {}} options={[{ value: 'a', label: 'One large', icon: <svg data-testid="icon" /> }, { value: 'b', label: 'Same size' }]} />);
    const segment = screen.getByRole('radio', { name: 'One large' });
    expect(segment.firstElementChild).toBe(screen.getByTestId('icon'));
    expect(segment.lastElementChild!.textContent).toBe('One large');
    expect(segment.hasAttribute('aria-label')).toBe(false);
    fireEvent.mouseEnter(segment);
    fireEvent.focus(segment);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('names a segment that shows a sample through its label, and pill Tabs share the thumb', () => {
    render(
      <>
        <SegmentedControl label="Size" value="a" onChange={() => {}} options={options} />
        <Tabs variant="pill" items={[{ id: 'x', label: 'All' }]} value="x" onChange={() => {}} />
      </>,
    );
    expect(screen.getByRole('radio', { name: 'Large' }).textContent).toBe('L');
    expect(screen.getByRole('tab', { name: 'All' }).className.split(' ')).toContain('on-pale');
  });
});

describe('Tabs', () => {
  it('move with Left and Right, and leave Up and Down to the page around them', () => {
    const onChange = vi.fn();
    render(<Tabs label="Kind" value="all" onChange={onChange} items={['All', 'Movies', 'Series'].map((label) => ({ id: label.toLowerCase(), label }))} />);
    const tab = screen.getByRole('tab', { name: 'All' });
    // fireEvent answers false where the key was taken.
    expect(fireEvent.keyDown(tab, { key: 'ArrowDown' })).toBe(true);
    expect(fireEvent.keyDown(tab, { key: 'ArrowUp' })).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
    expect(fireEvent.keyDown(tab, { key: 'ArrowRight' })).toBe(false);
    expect(onChange).toHaveBeenCalledWith('movies');
  });
});

describe('Select on a phone', () => {
  const options = [{ value: '', label: 'All sources' }, { value: 'a', label: 'Northwind Premium' }];

  it('can be its icon alone, over a select that opens the same list, pale once something is picked', () => {
    const { rerender, container } = render(<Select aria-label="Filter by source" value="" onValueChange={() => {}} options={options} phoneIcon={<i data-testid="icon" />} className="w-auto" />);
    const select = screen.getByRole('combobox', { name: 'Filter by source' });
    const face = screen.getByTestId('icon').parentElement!;
    // Only below sm, and seen through there: it is still what a finger and a screen reader reach.
    expect(face.className).toContain('sm:hidden');
    expect(face.getAttribute('aria-hidden')).toBe('true');
    expect(select.className).toContain('max-sm:opacity-0');
    // Its padding is wider than the round face: with it the select took the presses beside it.
    expect(select.className).toContain('max-sm:p-0');
    // The room its longest option needs is for the wide one only.
    expect(container.querySelector('[data-select-sizer]')!.className).toContain('max-sm:hidden');
    expect(face.className).toContain('pill-dark');
    rerender(<Select aria-label="Filter by source" value="a" onValueChange={() => {}} options={options} phoneIcon={<i data-testid="icon" />} className="w-auto" />);
    expect(screen.getByTestId('icon').parentElement!.className).toContain('on-pale');
  });
});

describe('IconButton tooltip', () => {
  it('shows the themed tooltip with the shortcut as key caps instead of a native title', () => {
    vi.useFakeTimers();
    render(<IconButton label="Open command palette" shortcut="mod+k" icon={<svg />} />);
    const button = screen.getByRole('button', { name: 'Open command palette' });
    expect(button.hasAttribute('title')).toBe(false);
    fireEvent.mouseEnter(button);
    expect(screen.queryByRole('tooltip')).toBeNull();
    act(() => vi.advanceTimersByTime(400));
    const tip = screen.getByRole('tooltip');
    expect(tip.textContent).toMatch(/^Open command palette/);
    expect([...tip.querySelectorAll('kbd')].map((k) => k.textContent)).toEqual(['Ctrl', 'K']);
    // It repeats the accessible name, so it does not describe the button a second time.
    expect(button.hasAttribute('aria-describedby')).toBe(false);
    fireEvent.mouseLeave(button);
    // It stays a moment, so the pointer can reach it (WCAG 1.4.13), then goes.
    act(() => vi.advanceTimersByTime(TOOLTIP_CLOSE_MS));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('describes the button when the tooltip says more than the name, and can be turned off', () => {
    vi.useFakeTimers();
    render(
      <>
        <IconButton label="Watched" tooltip="Marked as watched. Press to undo." icon={<svg />} />
        <IconButton label="Close" tooltip={false} icon={<svg />} />
      </>,
    );
    const watched = screen.getByRole('button', { name: 'Watched' });
    fireEvent.mouseEnter(watched);
    act(() => vi.advanceTimersByTime(400));
    const tip = screen.getByRole('tooltip');
    expect(tip.textContent).toBe('Marked as watched. Press to undo.');
    expect(watched.getAttribute('aria-describedby')).toBe(tip.id);
    fireEvent.mouseLeave(watched);
    act(() => vi.advanceTimersByTime(1000));
    const close = screen.getByRole('button', { name: 'Close' });
    fireEvent.mouseEnter(close);
    act(() => vi.advanceTimersByTime(400));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('ignores the mouse events a touch sends after a tap', () => {
    vi.useFakeTimers();
    render(<IconButton label="Mute" icon={<svg />} />);
    const button = screen.getByRole('button', { name: 'Mute' });
    fireEvent.pointerEnter(button, { pointerType: 'touch' });
    fireEvent.mouseEnter(button);
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.pointerEnter(button, { pointerType: 'mouse' });
    fireEvent.mouseEnter(button);
    act(() => vi.advanceTimersByTime(400));
    expect(screen.getByRole('tooltip')).toBeTruthy();
  });

  it('grows to a 44 px target on touch screens', () => {
    render(<IconButton label="Close" icon={<svg />} size="sm" />);
    const cls = screen.getByRole('button', { name: 'Close' }).className;
    expect(cls).toContain('pointer-coarse:min-h-[calc(44rem/15)]');
    expect(cls).toContain('pointer-coarse:min-w-[calc(44rem/15)]');
    expect(buttonClass('secondary', 'md')).toContain('pointer-coarse:min-h-[calc(44rem/15)]');
    // h-12 is only 39 px in compact density: lg takes the floor too.
    expect(buttonClass('primary', 'lg')).toContain('pointer-coarse:min-h-[calc(44rem/15)]');
  });

  it('gives fields, segmented controls and pill tabs the same 44 px floor, so a touch toolbar lines up', () => {
    const floor = 'pointer-coarse:min-h-[calc(44rem/15)]';
    render(
      <>
        <Input aria-label="Name" />
        <SearchInput size="sm" value="q" onChange={() => {}} label="Filter" />
        <Select aria-label="Sort" options={[{ value: 'a', label: 'A' }]} />
        <SegmentedControl size="sm" label="View" value="a" onChange={() => {}} options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} />
        <Tabs variant="pill" label="Kind" value="all" onChange={() => {}} items={[{ id: 'all', label: 'All' }, { id: 'movies', label: 'Movies' }]} />
        <Tabs label="Section" value="one" onChange={() => {}} items={[{ id: 'one', label: 'One' }]} />
      </>,
    );
    expect(fieldClass('sm')).toContain(floor);
    expect(screen.getByRole('textbox', { name: 'Name' }).className).toContain(floor);
    expect(screen.getByRole('searchbox', { name: 'Filter' }).className).toContain(floor);
    expect(screen.getByRole('combobox', { name: 'Sort' }).className).toContain(floor);
    // The clear button grows inside the taller field and a 4 px band takes its target to 44 px;
    // the text's end padding grows past the band (end-1 plus 40 px is 43.75 px; pe-12 is 45 px),
    // so the button never covers the query.
    const clear = screen.getByRole('button', { name: 'Clear search' }).className;
    expect(clear).toContain('pointer-coarse:size-[calc(36rem/15)]');
    expect(clear).toContain('pointer-coarse:after:-inset-[calc(4rem/15)]');
    expect(screen.getByRole('searchbox', { name: 'Filter' }).className).toContain('pointer-coarse:pe-12');
    // The track takes the floor and its segments stretch to fill it.
    expect(screen.getByRole('radiogroup', { name: 'View' }).className).toContain(floor);
    // A band over the track's padding takes each segment's target to the track's 44 px (an sm
    // track pads by half a step).
    const segment = within(screen.getByRole('radiogroup', { name: 'View' })).getByRole('radio', { name: 'A' }).className;
    expect(segment).toContain('pointer-coarse:before:absolute');
    expect(segment).toContain('pointer-coarse:before:-inset-y-0.5');
    expect(segment).not.toContain('pointer-coarse:before:-inset-y-1');
    expect(within(screen.getByRole('tablist', { name: 'Kind' })).getByRole('tab', { name: 'All' }).className).toContain('pointer-coarse:before:-inset-y-1');
    const pills = screen.getByRole('tablist', { name: 'Kind' });
    expect(pills.className).toContain(floor);
    expect(within(pills).getByRole('tab', { name: 'All' }).className).toContain('pointer-coarse:self-stretch');
    // The parts of a page are chips, which reach 44 px with a band of their own (below).
    expect(within(screen.getByRole('tablist', { name: 'Section' })).getByRole('tab', { name: 'One' }).className).toBe(chipClass(true));
  });

  it('takes a chip’s target to 44 px on touch with an invisible band, in either density', () => {
    render(
      <FilterChip pressed={false} onClick={() => {}}>
        Sports
      </FilterChip>,
    );
    const cls = screen.getByRole('button', { name: 'Sports' }).className;
    expect(cls).toContain('relative');
    // h-10 is 35 px in compact density.
    const height = /pointer-coarse:min-h-\[calc\(([\d.]+)rem\/15\)\]/.exec(cls)![1];
    const band = /pointer-coarse:before:-inset-y-\[calc\(([\d.]+)rem\/15\)\]/.exec(cls)![1];
    expect(Number(height) + 2 * Number(band)).toBeGreaterThanOrEqual(44);
  });
});

describe('TOUCH_BAND', () => {
  it('reaches 44 px around what stays lower than that, and lets the pages’ own height be', () => {
    render(<Switch aria-label="Autoplay" checked onCheckedChange={() => {}} />);
    const cls = screen.getByRole('switch', { name: 'Autoplay' }).className;
    expect(cls.split(' ')).toEqual(expect.arrayContaining(['h-8', ...TOUCH_BAND.split(' ')]));
    // The band is in the middle of what it belongs to, and no box of its own in the page.
    expect(TOUCH_BAND.split(' ')).toEqual(
      expect.arrayContaining(['relative', ...['absolute', 'top-1/2', '-translate-y-1/2', 'h-[calc(44rem/15)]'].map((c) => `pointer-coarse:before:${c}`)]),
    );
  });
});

describe('Tooltip', () => {
  it('adds no wrapper and keeps the child’s own handlers and ref', () => {
    vi.useFakeTimers();
    const own = vi.fn();
    const ref = { current: null as HTMLButtonElement | null };
    const { container } = render(
      <Tooltip content="Guide" side="inline-end">
        <button ref={ref} type="button" onMouseEnter={own}>
          G
        </button>
      </Tooltip>,
    );
    const button = screen.getByRole('button', { name: 'G' });
    expect(button.parentElement).toBe(container);
    expect(ref.current).toBe(button);
    fireEvent.mouseEnter(button);
    act(() => vi.advanceTimersByTime(400));
    expect(own).toHaveBeenCalled();
    expect(screen.getByRole('tooltip').textContent).toBe('Guide');
  });

  // Inline JSX is a new element every render, which re-ran the placement effect; a new position
  // object each time re-rendered without end ("Maximum update depth exceeded").
  it('useTooltip takes content built as JSX in the caller’s render', () => {
    vi.useFakeTimers();
    function Item({ n }: { n: number }) {
      const { triggerProps, tooltip } = useTooltip({ content: <span>Item {n}</span> });
      return (
        <>
          <button type="button" {...triggerProps}>
            Open
          </button>
          {tooltip}
        </>
      );
    }
    const { rerender } = render(<Item n={1} />);
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Open' }));
    act(() => vi.advanceTimersByTime(400));
    expect(screen.getByRole('tooltip').textContent).toBe('Item 1');
    rerender(<Item n={2} />);
    expect(screen.getByRole('tooltip').textContent).toBe('Item 2');
  });
});

describe('overlay exits (usePresence)', () => {
  it('unmounts at once where nothing animates, so closing stays instant under reduced motion and in tests', () => {
    function Host() {
      const [open, setOpen] = useState(true);
      return (
        <Dialog open={open} onClose={() => setOpen(false)} title="Rename">
          <p>Body</p>
        </Dialog>
      );
    }
    render(<Host />);
    expect(screen.getByRole('dialog').parentElement!.dataset['state']).toBe('open');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps a toast that left in its place while it plays its exit', () => {
    const rec = (id: string): ToastRecord => ({ id, title: id, variant: 'info', createdAt: 0 });
    const shown = [rec('a'), rec('b'), rec('c')].map((t) => ({ t, leaving: false }));
    const next = mergeShownToasts(shown, [rec('a'), rec('c'), rec('d')], true);
    expect(next.map((x) => `${x.t.id}${x.leaving ? '-' : ''}`)).toEqual(['a', 'b-', 'c', 'd']);
    // No exits (reduced motion, no Web Animations): the stack is the store's.
    expect(mergeShownToasts(shown, [rec('a')], false).map((x) => x.t.id)).toEqual(['a']);
    // A toast that comes back under its id is live again.
    expect(mergeShownToasts(next, [rec('a'), rec('b')], true).map((x) => `${x.t.id}${x.leaving ? '-' : ''}`)).toEqual(['a', 'b', 'c-', 'd-']);
  });

  it('the default Menu trigger is an IconButton named and tooltipped by its label', () => {
    render(<Menu label="Channel actions" items={[{ id: 'a', label: 'Play', onSelect: () => {} }]} />);
    const trigger = screen.getByRole('button', { name: 'Channel actions' });
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.hasAttribute('title')).toBe(false);
  });

  it('Menu fills an item for keyboard focus only, and hides key hints from a finger', () => {
    render(
      <Menu
        label="Source actions"
        items={[
          { id: 'a', label: 'Refresh all', hint: 'mod+r', onSelect: () => {} },
          { id: 'b', label: 'Remove', danger: true, onSelect: () => {} },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Source actions' }));
    const [first, danger] = screen.getAllByRole('menuitem');
    // Opened by a click, the first item has focus: a plain focus fill made it look already chosen.
    for (const item of [first!, danger!]) {
      const cls = item.className.split(/\s+/);
      expect(cls.some((c) => /^focus:(bg-|on-)/.test(c))).toBe(false);
      expect(cls.some((c) => /^focus-visible:(bg-|on-)/.test(c))).toBe(true);
    }
    expect(within(first!).getByText('mod+r').className).toContain('pointer-coarse:hidden');
  });

  describe('Menu on a phone', () => {
    const original = window.matchMedia;
    const answer = (phone: boolean) => {
      window.matchMedia = ((query: string) => ({
        matches: phone && query === MENU_SHEET_QUERY,
        media: query,
        onchange: null,
        addListener() {},
        removeListener() {},
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent: () => false,
      })) as unknown as typeof window.matchMedia;
    };
    afterEach(() => {
      window.matchMedia = original;
    });
    const items = [
      { id: 'play', label: 'Play', onSelect: vi.fn() },
      { id: 'sep', type: 'separator' as const },
      { id: 'remove', label: 'Remove from history', danger: true, onSelect: vi.fn() },
    ];

    it('opens as a bottom sheet over a scrim, headed by its row, with the same items and keys', () => {
      answer(true);
      render(<Menu label="Actions for ESPN HD" items={items} sheetHeader={{ title: 'ESPN HD', subtitle: 'NFL Live' }} />);
      const trigger = screen.getByRole('button', { name: 'Actions for ESPN HD' });
      fireEvent.click(trigger);
      const menu = screen.getByRole('menu', { name: 'Actions for ESPN HD' });
      expect(menu.hasAttribute('data-sheet')).toBe(true);
      expect(menu.className).toContain('bottom-0');
      expect(menu.className).toContain('rounded-t-sheet');
      // Not placed at the trigger: no measured top or left.
      expect(menu.style.top).toBe('');
      expect(document.querySelector('[data-menu-scrim]')).not.toBeNull();
      // The sheet names the row it covers.
      const header = within(menu).getByTestId('menu-sheet-header');
      expect(header.textContent).toContain('ESPN HD');
      expect(header.textContent).toContain('NFL Live');
      // The sheet takes focus itself, so no item looks chosen before a tap; the arrows start at the first.
      expect(document.activeElement).toBe(menu);
      fireEvent.keyDown(menu, { key: 'ArrowDown' });
      expect(document.activeElement?.textContent).toBe('Play');
      // A tap on the scrim closes it and leaves focus on the trigger.
      fireEvent.mouseDown(document.querySelector('[data-menu-scrim]')!);
      expect(screen.queryByRole('menu')).toBeNull();
      expect(document.activeElement).toBe(trigger);
      // An item still runs from the sheet.
      fireEvent.click(trigger);
      fireEvent.click(screen.getByRole('menuitem', { name: 'Remove from history' }));
      expect(items[2]!.onSelect).toHaveBeenCalledTimes(1);
    });

    it('starts ArrowUp at the last item while the sheet itself has focus', () => {
      answer(true);
      render(<Menu label="Actions for ESPN HD" items={items} />);
      fireEvent.click(screen.getByRole('button', { name: 'Actions for ESPN HD' }));
      const menu = screen.getByRole('menu');
      expect(document.activeElement).toBe(menu);
      // With no item focused, Up wraps to the end as it does from the first item.
      fireEvent.keyDown(menu, { key: 'ArrowUp' });
      expect(document.activeElement?.textContent).toBe('Remove from history');
    });

    it('stays a popover beside its trigger elsewhere, without the sheet header', () => {
      answer(false);
      render(<Menu label="Actions for ESPN HD" items={items} sheetHeader={{ title: 'ESPN HD' }} />);
      fireEvent.click(screen.getByRole('button', { name: 'Actions for ESPN HD' }));
      const menu = screen.getByRole('menu');
      expect(menu.hasAttribute('data-sheet')).toBe(false);
      expect(menu.className).toContain(MENU_BOX);
      expect(document.querySelector('[data-menu-scrim]')).toBeNull();
      expect(within(menu).queryByTestId('menu-sheet-header')).toBeNull();
      expect(document.activeElement?.textContent).toBe('Play');
    });
  });
});

describe('LivePill and MetaLine', () => {
  it('LivePill is a red dot and the word in the text around it; the dot pulses, or stays still in long lists', () => {
    const { container } = render(
      <>
        <LivePill />
        <LivePill dot="still" />
        <LivePill size="sm" />
      </>,
    );
    const pills = [...container.querySelectorAll<HTMLElement>('[data-live-pill]')];
    expect(pills.map((p) => p.textContent)).toEqual(['Live', 'Live', 'Live']);
    const dot = (p: HTMLElement) => p.querySelector('span[aria-hidden]')!.className;
    for (const p of pills) {
      expect(p.className.split(' ')).toContain('text-fg');
      expect(p.className).not.toContain('bg-');
      expect(dot(p)).toContain('bg-live-dot');
    }
    expect(dot(pills[0]!)).toContain('motion-safe:animate-live-pulse');
    expect(dot(pills[1]!)).not.toContain('animate-live-pulse');
    expect(pills[2]!.className).toContain('text-caption');
  });

  it('MetaLine drops empty items and draws one separator that is spoken as a comma', () => {
    const { container } = render(<MetaLine items={['2021', null, '1 h 52 min', false, '', 'PG-13']} />);
    const line = container.firstElementChild as HTMLElement;
    expect(line.textContent).toBe('2021·, 1 h 52 min·, PG-13');
    expect([...line.querySelectorAll('[aria-hidden]')].map((n) => n.textContent)).toEqual(['·', '·']);
    expect(render(<MetaLine items={[null, '']} />).container.firstChild).toBeNull();
  });
});

describe('page scaffold', () => {
  it('Page pads from the shared gutter and caps the width; headers carry the heading levels', () => {
    render(
      <MemoryRouter>
        <Page width="narrow" data-testid="page">
          <PageHeader title="Downloads" count="12" actions={<button type="button">Add</button>} />
          <SectionHeader title="Recent" count={3} seeAll={{ to: '/recent' }} />
        </Page>
      </MemoryRouter>,
    );
    const page = screen.getByTestId('page');
    expect(page.className).toContain('px-(--page-gutter)');
    // The cap is for what lies inside the gutters, which grow with the window.
    expect(page.className).toContain('max-w-[calc(60rem+2*var(--page-gutter))]');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Downloads12');
    expect(screen.getByRole('heading', { level: 2 }).className.split(' ')).toContain('text-title');
    const seeAll = screen.getByRole('link', { name: 'See all' });
    expect(seeAll.getAttribute('href')).toBe('/recent');
    // A 44 px touch target around the pill, drawn by nothing, in either density. The classes are the
    // exported SEE_ALL_LINK, which a rail that builds its own heading row uses too.
    expect(seeAll.className).toBe(SEE_ALL_LINK);
    expect(SEE_ALL_LINK).toContain('relative');
    const height = /pointer-coarse:min-h-\[calc\(([\d.]+)rem\/15\)\]/.exec(SEE_ALL_LINK)![1];
    const band = /pointer-coarse:after:-inset-y-\[calc\(([\d.]+)rem\/15\)\]/.exec(SEE_ALL_LINK)![1];
    expect(Number(height) + 2 * Number(band)).toBeGreaterThanOrEqual(44);
  });

  it('BackButton names its destination and can go back in history while showing the link', () => {
    const goBack = vi.fn();
    render(
      <MemoryRouter>
        <BackButton to="/movies" label="Movies" onClick={goBack} />
        <BackButton onClick={goBack} />
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: 'Movies' });
    expect(link.getAttribute('href')).toBe('/movies');
    fireEvent.click(link);
    expect(goBack).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(goBack).toHaveBeenCalledTimes(2);
  });
});

describe('Dialog sheet and header row', () => {
  const classes = () => screen.getByRole('dialog').className.split(/\s+/);

  it('stands a sheet on the on-screen keyboard while it is open (iPhone Safari keeps the layout viewport)', () => {
    const vv = Object.assign(new EventTarget(), { height: 844, offsetTop: 0, scale: 1 });
    const had = Object.getOwnPropertyDescriptor(window, 'visualViewport');
    const height = window.innerHeight;
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 });
    try {
      render(
        <Dialog open onClose={() => {}} title="Add a source">
          <input aria-label="URL" />
        </Dialog>,
      );
      const layer = () => screen.getByRole('dialog').parentElement!;
      expect(layer().style.getPropertyValue('--kb-inset')).toBe('0px');
      act(() => {
        vv.height = 500;
        vv.dispatchEvent(new Event('resize'));
      });
      expect(layer().style.getPropertyValue('--kb-inset')).toBe('344px');
      // Pinch zoom shrinks the visual viewport too; the sheet stays where it is.
      act(() => {
        vv.scale = 2;
        vv.dispatchEvent(new Event('resize'));
      });
      expect(layer().style.getPropertyValue('--kb-inset')).toBe('0px');
    } finally {
      if (had) Object.defineProperty(window, 'visualViewport', had);
      else delete (window as { visualViewport?: unknown }).visualViewport;
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
    }
  });

  it("`sheet` makes a bottom sheet below sm, and a caller's max-sm height cap wins over the sheet's", () => {
    const { rerender } = render(
      <Dialog open onClose={() => {}} title="Sort and filter" sheet>
        <p>Body</p>
      </Dialog>,
    );
    expect(classes()).toEqual(
      expect.arrayContaining([
        'max-sm:fixed',
        'max-sm:inset-x-0',
        'max-sm:bottom-[var(--kb-inset,0px)]',
        'max-sm:rounded-b-none',
        'max-sm:max-h-[calc(100dvh-var(--kb-inset,0px)-max(1.5rem,var(--toast-reserve,0px)))]',
        'max-sm:motion-safe:animate-sheet-in',
        // A narrower gutter on a phone, for the header, body and footer alike.
        'max-sm:[--dialog-gutter:1.25rem]',
      ]),
    );
    // The floating card's phone height cap gives way to the sheet's, not the other way round.
    expect(classes().filter((c) => c.startsWith('max-sm:max-h-'))).toEqual(['max-sm:max-h-[calc(100dvh-var(--kb-inset,0px)-max(1.5rem,var(--toast-reserve,0px)))]']);
    rerender(
      <Dialog open onClose={() => {}} title="Sort and filter" sheet className="max-sm:max-h-[70dvh]">
        <p>Body</p>
      </Dialog>,
    );
    expect(classes().filter((c) => c.startsWith('max-sm:max-h-'))).toEqual(['max-sm:max-h-[70dvh]']);
  });

  it('is a sheet by default for sm, md and lg dialogs with a header row, and a card otherwise', () => {
    const { rerender } = render(
      <Dialog open onClose={() => {}} title="Rename" size="sm">
        <p>Body</p>
      </Dialog>,
    );
    expect(classes()).toContain('max-sm:fixed');
    expect(classes()).toContain('max-sm:motion-safe:animate-sheet-in');
    for (const size of ['md', 'lg'] as const) {
      rerender(
        <Dialog open onClose={() => {}} title="Rename" size={size}>
          <p>Body</p>
        </Dialog>,
      );
      expect(classes()).toContain('max-sm:fixed');
    }
    // A wide dialog, a headerless one (the command palette) and an explicit opt-out stay cards.
    rerender(
      <Dialog open onClose={() => {}} title="Trailer" size="xl">
        <p>Body</p>
      </Dialog>,
    );
    expect(classes()).not.toContain('max-sm:fixed');
    rerender(
      <Dialog open onClose={() => {}} title="Command palette" hideTitle hideClose>
        <p>Body</p>
      </Dialog>,
    );
    expect(classes()).not.toContain('max-sm:fixed');
    rerender(
      <Dialog open onClose={() => {}} title="Rename" sheet={false}>
        <p>Body</p>
      </Dialog>,
    );
    expect(classes()).not.toContain('max-sm:fixed');
    expect(classes()).toContain('motion-safe:animate-pop-in');
    rerender(
      <Dialog open onClose={() => {}} title="Details" placement="end" sheet>
        <p>Body</p>
      </Dialog>,
    );
    expect(classes()).not.toContain('max-sm:fixed');
    expect(classes()).toContain('motion-safe:animate-drawer-in');
  });

  it('draws no header row with neither a visible title nor a close button, and keeps its name and description', () => {
    render(
      <Dialog open onClose={() => {}} title="Command palette" description="Search commands and pages" hideTitle hideClose>
        <input aria-label="Query" />
      </Dialog>,
    );
    // The command palette's name and description come from the hidden title.
    const dialog = screen.getByRole('dialog', { name: 'Command palette' });
    expect(document.getElementById(dialog.getAttribute('aria-describedby')!)!.textContent).toBe('Search commands and pages');
    // The body comes first: the only element before it is the visually hidden title, with no padding.
    const first = dialog.firstElementChild as HTMLElement;
    expect(first.className).toBe('sr-only');
    expect(within(first).getByRole('heading', { level: 2, name: 'Command palette' })).toBeTruthy();
    expect(dialog.querySelector('.pt-7')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  });

  it('keeps the row, with its close button, when only the title is hidden', () => {
    render(
      <Dialog open onClose={() => {}} title="Rename" hideTitle>
        <p>Body</p>
      </Dialog>,
    );
    const row = screen.getByRole('dialog', { name: 'Rename' }).firstElementChild as HTMLElement;
    expect(row.className).toContain('pt-7');
    expect(within(row).getByRole('button', { name: 'Close' })).toBeTruthy();
  });
});

describe('SourceMonogram', () => {
  it("draws the source's initials on its name's hue, hidden from screen readers, with the caller's size and testId", () => {
    render(
      <>
        <SourceMonogram name="Night Portal HD" className="size-9 rounded-md" testId="mark">
          <span data-testid="error-dot" />
        </SourceMonogram>
        <SourceMonogram name="Night Portal HD" testId="same" />
        <SourceMonogram name="Riverside" testId="other" />
      </>,
    );
    const mark = screen.getByTestId('mark');
    expect(mark.textContent).toBe('NP');
    expect(screen.getByTestId('other').textContent).toBe('RI');
    expect(mark.getAttribute('aria-hidden')).toBe('true');
    expect(mark.className).toContain('size-9');
    expect(within(mark).getByTestId('error-dot')).toBeTruthy();
    // One name, one look, wherever it is drawn; another name gets its own hue.
    expect(nameHue('Night Portal HD')).not.toBe(nameHue('Riverside'));
    expect(mark.getAttribute('style')).toBe(screen.getByTestId('same').getAttribute('style'));
    expect(mark.getAttribute('style')).not.toBe(screen.getByTestId('other').getAttribute('style'));
    // The shared tint, as every other tile without a picture.
    expect(mark.style.getPropertyValue('--tint-dark')).toBe(tintFill('Night Portal HD'));
    for (const c of TINT.split(' ')) expect(mark.className.split(' ')).toContain(c);
  });
});

describe('artwork fallback tint (src/ui/tint.ts)', () => {
  it('a poster without artwork takes its title’s tint, the same in every theme and on the player', () => {
    const { container } = render(<Poster src={undefined} alt="" label="Harbor Lights" />);
    const el = container.querySelector<HTMLElement>('[data-poster-fallback]')!;
    expect(el.style.getPropertyValue('--tint-dark')).toBe(tintFill('Harbor Lights'));
    expect(el.className.split(' ')).toEqual(expect.arrayContaining(TINT.split(' ')));
    // The light theme is a brighter room with white text, so a tile needs no pale version.
    expect(TINT).not.toContain('light:');
    expect(el.className).not.toContain('light:');
  });

  it('gives one name the same colour in every recipe', () => {
    expect(tintFill('US| ESPN HD')).toBe(`linear-gradient(160deg, ${tintOf('US| ESPN HD').dark[0]}, ${tintOf('US| ESPN HD').dark[1]})`);
    expect(tintOf('US| ESPN HD')).toBe(tintOf('US| ESPN HD'));
    expect(hueOf('Harbor Lights') % 12).toBe((nameHue('Harbor Lights') - 15) / 30);
  });
});

describe('type scale (DS-TYPE-SCALE)', () => {
  const globals = readFileSync(join(__dirname, '..', '..', 'styles', 'globals.css'), 'utf8');
  const token = (name: string) => new RegExp(`--text-${name}:\\s*([^;]+);`).exec(globals)?.[1]?.replace(/\/\*.*?\*\//g, '').trim();

  it('draws the stock text-xs and text-sm at the scale’s caption and body-sm sizes', () => {
    expect(token('caption')).toBe('0.8125rem');
    expect(token('xs')).toBe(token('caption'));
    expect(token('xs--line-height')).toBe(token('caption--line-height'));
    expect(token('body-sm')).toBe('0.875rem');
    expect(token('sm')).toBe(token('body-sm'));
    expect(token('sm--line-height')).toBe(token('body-sm--line-height'));
  });
});

describe('icon stroke (DS-ICON-STROKE)', () => {
  const globals = readFileSync(join(__dirname, '..', '..', 'styles', 'globals.css'), 'utf8');
  // The rules that set a stroke, last one first: they are unlayered, and the later ones say more.
  const rules = [...globals.matchAll(/((?:^ {2}svg\.lucide[^{};]*,\n)*^ {2}svg\.lucide[^{};]*)\{\s*stroke-width:\s*([\d.]+);\s*\}/gm)].map((m) => [m[1]!.trim(), m[2]!] as const).reverse();
  const strokeOf = (el: Element) => rules.find(([selector]) => el.matches(selector))?.[1] ?? 'own';

  it('draws the line as heavy as the words beside it, lighter in big art, and leaves an icon’s own stroke alone', () => {
    const { container } = render(
      <>
        <House data-i="16" size={16} />
        <House data-i="18" size={18} />
        <House data-i="24" size={24} />
        <House data-i="32" size={32} />
        <House data-i="class-4" className="size-4" />
        <House data-i="class-5" className="size-5" />
        <House data-i="class-10" className="size-10" />
        <Check data-i="own" size={18} strokeWidth={3} />
      </>,
    );
    const icon = (k: string) => container.querySelector(`[data-i="${k}"]`)!;
    expect(rules).toHaveLength(3);
    expect(strokeOf(icon('16'))).toBe('2.4');
    expect(strokeOf(icon('18'))).toBe('2.25');
    expect(strokeOf(icon('24'))).toBe('2.25');
    expect(strokeOf(icon('32'))).toBe('1.75');
    // A size class renders at its own size whatever Lucide's 24 px width attribute says.
    expect(strokeOf(icon('class-4'))).toBe('2.4');
    expect(strokeOf(icon('class-5'))).toBe('2.25');
    expect(strokeOf(icon('class-10'))).toBe('1.75');
    expect(strokeOf(icon('own'))).toBe('own');
  });
});

describe('icon size utilities (DS-ICON-SCALE)', () => {
  const globals = readFileSync(join(__dirname, '..', '..', 'styles', 'globals.css'), 'utf8');
  // The unlayered rule that sizes an icon, as px at 100 % ('' when none matches).
  const rules = [...globals.matchAll(/^(svg\.lucide\.size-[^{]+)\{\s*width: calc\(([\d.]+)rem \/ 15\);/gm)].map((m) => [m[1]!.trim(), m[2]!] as const);
  const sizeOf = (el: Element) => rules.find(([sel]) => el.matches(sel))?.[1] ?? '';

  it('puts size-3 to size-6 on Lucide icons on the 12/14/16/18/24 scale, and leaves variant sizes alone', () => {
    const { container } = render(
      <>
        <House data-i="3" className="size-3" />
        <House data-i="3.5" className="size-3.5" />
        <House data-i="4" className="size-4 text-fg-muted" />
        <House data-i="5" className="size-5" />
        <House data-i="6" className="size-6" />
        <House data-i="coarse" className="size-4 pointer-coarse:size-5" />
      </>,
    );
    const icon = (k: string) => container.querySelector(`[data-i="${k}"]`)!;
    expect(['3', '3.5', '4', '5', '6'].map((k) => sizeOf(icon(k)))).toEqual(['12', '14', '16', '18', '24']);
    expect(sizeOf(icon('coarse'))).toBe('');
  });
});

describe('touch text fields (phone-02)', () => {
  const globals = readFileSync(join(__dirname, '..', '..', 'styles', 'globals.css'), 'utf8');
  // The selector of the rule inside the coarse-pointer block that sets the 16 px floor.
  const block = /@media \(pointer: coarse\)\s*\{\s*([^{}]+)\{\s*font-size:\s*max\(16px, 1rem\);\s*\}/.exec(globals);
  const selector = (block?.[1] ?? '').trim();

  it('keeps every text field at 16 px or more on touch, so iPhone Safari does not zoom on focus', () => {
    expect(selector).not.toBe('');
    const { container } = render(
      <>
        <input data-f="text" />
        <input data-f="search" type="search" />
        <input data-f="password" type="password" />
        <textarea data-f="area" />
        <Select data-f="select" options={[{ value: 'a', label: 'A' }]} className="w-auto" />
        <input data-f="check" type="checkbox" />
        <input data-f="range" type="range" />
      </>,
    );
    const el = (k: string) => container.querySelector(`[data-f="${k}"]`)!;
    for (const k of ['text', 'search', 'password', 'area', 'select']) expect(el(k).matches(selector)).toBe(true);
    // The select's invisible sizer grows with it, or the wider label would be cut.
    expect(container.querySelector('[data-select-sizer]')!.matches(selector)).toBe(true);
    expect(el('check').matches(selector)).toBe(false);
    expect(el('range').matches(selector)).toBe(false);
  });
});

describe('features use the kit controls (DS-DUPLICATE-CONTROLS)', () => {
  const ROOT = join(__dirname, '..', '..');
  function sources(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const full = join(dir, e.name);
      if (e.isDirectory()) return e.name === 'test' ? [] : sources(full);
      return /\.tsx$/.test(e.name) && !/\.test\.tsx$/.test(e.name) ? [full] : [];
    });
  }
  const files = [...sources(join(ROOT, 'features')), ...sources(join(ROOT, 'shell'))];
  const rel = (f: string) => relative(ROOT, f).split(sep).join('/');

  it('draws no switch, checkbox or radio input of its own', () => {
    const own = files.flatMap((f) => {
      const text = readFileSync(f, 'utf8');
      return [/role="switch"/, /type="checkbox"/, /type="radio"/].filter((re) => re.test(text)).map((re) => `${rel(f)}: ${re.source}`);
    });
    expect(own).toEqual([]);
  });

  // Round 2: settings drew Chromium's own grey range control. A page slider is the kit Slider. The
  // level sliders over video keep their own look: the player's white `.player-range` (player.css).
  it('draws no range input of its own outside the level sliders over video', () => {
    const own = files.flatMap((f) => {
      const text = readFileSync(f, 'utf8');
      return [...text.matchAll(/<input\b((?:=>|[^>])*?)\/?>/gs)]
        .filter((m) => /type="range"/.test(m[1]!) && !/\bplayer-range\b/.test(m[1]!))
        .map((m) => `${rel(f)}:${text.slice(0, m.index).split('\n').length}`);
    });
    expect(own).toEqual([]);
  });

  // The base focus rule for text fields (globals.css) lives in @layer base, so a field's own
  // border colour utility outranks its focus border: the fullscreen channel search showed only a
  // faint glow when focused. A hand-built field takes fieldClass, or names its focus look.
  it('a hand-built text field with its own border colour also sets a focus border or ring', () => {
    const NOT_TEXT = new Set(['checkbox', 'radio', 'range', 'color', 'file', 'button', 'submit', 'reset', 'hidden']);
    // A resting border colour: border-<x> that is not a width, side or style (variants such as
    // hover: or aria-[…]: sit after a colon, so they do not count).
    const restingColour = /(?:^|[\s'"`])border-(?!(?:[xytbselr](?:-\d+)?|\d+|solid|dashed|dotted|double|none|hidden)(?![\w/-]))[\w/[\]().-]+/;
    const focusLook = /fieldClass\(|focus(?:-visible)?:(?:border-|ring-|outline-(?!none))/;
    const bare = files.flatMap((f) => {
      const text = readFileSync(f, 'utf8');
      // The opening tag, attributes included (an arrow's => does not end it).
      return [...text.matchAll(/<(input|textarea|select)\b((?:=>|[^>])*?)\/?>/gs)]
        .filter((m) => {
          const attrs = m[2]!;
          const type = /\btype=["']([\w-]+)["']/.exec(attrs)?.[1];
          return !(type && NOT_TEXT.has(type)) && restingColour.test(attrs) && !focusLook.test(attrs);
        })
        .map((m) => `${rel(f)}:${text.slice(0, m.index).split('\n').length}`);
    });
    expect(bare).toEqual([]);
  });

  // A px text size ignores the UI scale (DayChart's 11 px labels stayed small at 125 %).
  it('sizes no text in px', () => {
    const px = files.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/\btext-\[\d+(?:\.\d+)?px\]/g)].map((m) => `${rel(f)}: ${m[0]}`));
    expect(px).toEqual([]);
  });

  it('puts no native title on an IconButton', () => {
    const titled = files.filter((f) => /<IconButton\b[^>]*?\btitle=/s.test(readFileSync(f, 'utf8')));
    // IconButtonProps has no `title` (TypeScript rejects it); this keeps a cast from sneaking one in.
    expect(titled.map(rel)).toEqual([]);
  });
});
