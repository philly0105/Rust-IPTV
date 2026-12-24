import { Languages, WifiOff } from 'lucide-react';

import { toast } from '@/ui';

import { EmptyPanel, ErrorPanel } from '../../states/States';
import type { GallerySection } from '../types';

const say = (title: string) => () => toast({ title });

function Panels() {
  return (
    <div className="grid gap-6 px-(--page-gutter) lg:grid-cols-2">
      <div className="min-w-0 rounded-lg ring-1 ring-edge">
        <EmptyPanel
          size="page"
          icon={<Languages size={24} />}
          title="Nothing in this language"
          description="This tab has no titles in French. Pick another language or show every language."
          action={{ label: 'Show every language', onClick: say('Every language') }}
          secondaryAction={{ label: 'Exit', onClick: say('Exit') }}
        />
      </div>
      <div className="min-w-0 rounded-lg ring-1 ring-edge">
        <ErrorPanel
          size="page"
          icon={<WifiOff size={24} />}
          title="The titles did not load"
          description="The server stopped answering. Check that it is running, then try again."
          retry={{ label: 'Try again', onClick: say('Retrying') }}
          action={{ label: 'Exit', onClick: say('Exit') }}
        />
      </div>
      <EmptyPanel size="inline" title="My List is empty here" description="Titles you add from this tab show up in this row." />
      <ErrorPanel size="inline" title="This row did not load" retry={{ label: 'Try again', onClick: say('Retrying') }} />
    </div>
  );
}

export const section: GallerySection = {
  id: 'states-panels',
  title: 'Empty and error panels',
  order: 92,
  render: () => <Panels />,
};
