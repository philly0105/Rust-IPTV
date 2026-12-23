import { Bookmark, Play, Plus, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { Badge, Button, IconButton, Input, SearchInput, SegmentedControl, Select, Switch } from '@/ui';

import type { GallerySection } from '../types';

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-lg bg-surface p-4 ring-1 ring-edge">
      <h3 className="text-sm font-semibold text-fg-muted">{title}</h3>
      {children}
    </div>
  );
}

function Controls() {
  const [on, setOn] = useState(true);
  const [off, setOff] = useState(false);
  const [lang, setLang] = useState('en');
  const [sort, setSort] = useState<'added' | 'rating' | 'name'>('added');
  const [query, setQuery] = useState('quiet');
  return (
    <div className="grid gap-4 px-(--page-gutter) md:grid-cols-2">
      <Group title="Buttons on the page">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" icon={<Play aria-hidden size={16} />}>
            Play
          </Button>
          <Button variant="secondary" icon={<Plus aria-hidden size={16} />}>
            My List
          </Button>
          <Button variant="ghost">More info</Button>
          <Button variant="danger" icon={<Trash2 aria-hidden size={16} />}>
            Remove
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" size="sm">
            Small
          </Button>
          <Button variant="secondary" disabled>
            Disabled
          </Button>
          <Button variant="primary" loading>
            Loading
          </Button>
          <IconButton label="Add to My List" icon={<Bookmark aria-hidden size={18} />} variant="secondary" />
        </div>
      </Group>
      <Group title="Buttons on a raised surface">
        <div className="flex flex-wrap items-center gap-2 rounded-md bg-surface-3 p-3">
          <Button variant="primary">Resume</Button>
          <Button variant="secondary">Episodes</Button>
          <Button variant="ghost">Trailer</Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="accent">New</Badge>
          <Badge variant="neutral">4K</Badge>
          <Badge variant="live">Live</Badge>
          <Badge variant="success">Watched</Badge>
          <Badge variant="outline">16+</Badge>
        </div>
      </Group>
      <Group title="Fields">
        <SearchInput value={query} onChange={setQuery} label="Search this service" placeholder="Titles, people, genres" />
        <Input label="A text field" placeholder="Type here" />
        <Select
          label="Language"
          value={lang}
          onValueChange={setLang}
          options={[
            { value: 'en', label: 'English' },
            { value: 'fr', label: 'French' },
            { value: 'all', label: 'Every language' },
          ]}
        />
      </Group>
      <Group title="Switches and choices">
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>Banner motion</span>
          <Switch checked={on} onCheckedChange={setOn} aria-label="Banner motion" />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>Trailers in banners</span>
          <Switch checked={off} onCheckedChange={setOff} aria-label="Trailers in banners" />
        </label>
        <SegmentedControl
          label="Sort"
          value={sort}
          onChange={setSort}
          options={[
            { value: 'added', label: 'Newest' },
            { value: 'rating', label: 'Top rated' },
            { value: 'name', label: 'A to Z' },
          ]}
        />
      </Group>
    </div>
  );
}

export const section: GallerySection = {
  id: 'chrome-controls',
  title: 'Buttons and fields',
  order: 80,
  render: () => <Controls />,
};
