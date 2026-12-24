import { CircleAlert, CircleCheck, Info, ListPlus, Share2, Star, Trash2, X } from 'lucide-react';
import { useState } from 'react';

import { Button, Dialog, Menu, toast } from '@/ui';

import type { GallerySection } from '../types';

/*
 * Dialogs, menus and toasts render in a portal under <body>, outside the page. They take the look
 * because the look's tokens sit on <html>. The still copies below are drawn with the same surface,
 * edge, shadow and radius tokens as the real ones, so a capture shows them without a click; the
 * buttons open the real thing.
 */

function StillDialog() {
  return (
    <div className="flex w-full max-w-md flex-col gap-4 rounded-xl border border-edge bg-surface p-6 text-fg shadow-3" aria-hidden>
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-title-sm font-semibold">Leave this group out?</p>
          <p className="text-sm text-fg-muted">Its 48 titles stop showing in this tab. You can bring it back from the same sheet.</p>
        </div>
        <span className="grid size-[calc(24rem/15)] place-items-center rounded-sm text-fg-subtle">
          <X size={16} />
        </span>
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" tabIndex={-1}>
          Cancel
        </Button>
        <Button variant="primary" tabIndex={-1}>
          Leave out
        </Button>
      </div>
    </div>
  );
}

function StillMenu() {
  const items = [
    { icon: <ListPlus size={16} />, label: 'Add to My List', hint: '' },
    { icon: <Star size={16} />, label: 'Mark as watched', hint: 'W' },
    { icon: <Share2 size={16} />, label: 'Copy link', hint: '' },
  ];
  return (
    <div className="w-56 rounded-lg border border-edge bg-surface p-1 text-sm shadow-2" aria-hidden>
      {items.map((it, i) => (
        <div key={it.label} className={i === 1 ? 'flex h-9 items-center gap-3 rounded-md bg-hover px-3 text-fg' : 'flex h-9 items-center gap-3 rounded-md px-3 text-fg'}>
          <span className="flex w-4 justify-center text-fg-muted">{it.icon}</span>
          <span className="flex-1 truncate">{it.label}</span>
          {it.hint && <span className="text-xs text-fg-subtle">{it.hint}</span>}
        </div>
      ))}
      <div className="my-1 h-px bg-divider" />
      <div className="flex h-9 items-center gap-3 rounded-md px-3 text-danger">
        <span className="flex w-4 justify-center">
          <Trash2 size={16} />
        </span>
        <span>Remove from row</span>
      </div>
    </div>
  );
}

const TOASTS = [
  { variant: 'info', icon: Info, tone: 'text-fg-muted', bar: 'bg-fg-subtle', title: 'Added to My List' },
  { variant: 'success', icon: CircleCheck, tone: 'text-success', bar: 'bg-success', title: 'Download finished' },
  { variant: 'error', icon: CircleAlert, tone: 'text-danger', bar: 'bg-danger', title: 'This title could not be played' },
] as const;

function StillToasts() {
  return (
    <div className="flex w-full max-w-sm flex-col gap-2" aria-hidden>
      {TOASTS.map((t) => (
        <div key={t.variant} className="relative flex gap-3 overflow-hidden rounded-lg border border-edge bg-surface-2 py-3 ps-4 pe-3 shadow-2">
          <span className={`absolute inset-y-0 start-0 w-1 ${t.bar}`} />
          <t.icon size={18} className={`mt-0.5 shrink-0 ${t.tone}`} />
          <p className="text-sm font-semibold text-fg">{t.title}</p>
        </div>
      ))}
    </div>
  );
}

function Overlays() {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-6 px-(--page-gutter)">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => setOpen(true)}>
          Open the dialog
        </Button>
        <Menu
          label="Open the menu"
          trigger={<span className="inline-flex h-10 items-center rounded-md border border-edge bg-surface-2 px-4 text-sm font-medium">Open the menu</span>}
          items={[
            { id: 'list', label: 'Add to My List', onSelect: () => toast({ title: 'Added to My List' }) },
            { id: 'watched', label: 'Mark as watched', onSelect: () => toast({ title: 'Marked as watched', variant: 'success' }) },
            { id: 'sep', type: 'separator' },
            { id: 'remove', label: 'Remove from row', danger: true, onSelect: () => toast({ title: 'Removed', variant: 'warning' }) },
          ]}
        />
        <Button variant="ghost" onClick={() => TOASTS.forEach((t) => toast({ title: t.title, variant: t.variant }))}>
          Show toasts
        </Button>
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,28rem)_auto_minmax(0,24rem)]">
        <StillDialog />
        <StillMenu />
        <StillToasts />
      </div>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Leave this group out?"
        description="Its 48 titles stop showing in this tab. You can bring it back from the same sheet."
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => setOpen(false)}>
              Leave out
            </Button>
          </>
        }
      />
    </div>
  );
}

export const section: GallerySection = {
  id: 'chrome-overlays',
  title: 'Dialog, menu and toasts',
  order: 82,
  render: () => <Overlays />,
};
