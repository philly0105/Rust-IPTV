import { PageSkeleton } from '../../states/States';
import type { GallerySection } from '../types';

function Skeletons() {
  return (
    <div className="grid gap-6 px-(--page-gutter) lg:grid-cols-2">
      <figure className="m-0 flex min-w-0 flex-col gap-2">
        <div className="relative h-[38rem] overflow-hidden rounded-lg ring-1 ring-edge">
          <PageSkeleton variant="home" />
        </div>
        <figcaption className="text-sm text-fg-subtle">Home while the look or the rows load</figcaption>
      </figure>
      <figure className="m-0 flex min-w-0 flex-col gap-2">
        <div className="relative h-[38rem] overflow-hidden rounded-lg ring-1 ring-edge">
          <PageSkeleton variant="grid" />
        </div>
        <figcaption className="text-sm text-fg-subtle">A grid page (Series, Movies, See all) loading</figcaption>
      </figure>
    </div>
  );
}

export const section: GallerySection = {
  id: 'states-skeleton',
  title: 'Page skeletons',
  order: 90,
  render: () => <Skeletons />,
};
