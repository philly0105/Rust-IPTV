/**
 * The pages inside a Streaming tab, loaded together as one chunk by the route table. Each reads
 * its service and params from the router and the look from `useServiceTheme()`; only the browse
 * page takes a prop, its kind.
 */

import type { ServiceKind } from '@/api/types';

import { ServiceLanding } from './Landing';

export { ServiceGridPage, ServiceMyListPage, ServiceSearchPage } from './Grids';
export { ServiceMoviePage, ServiceSeriesPage } from './ServiceTitlePage';

export function ServiceHomePage() {
  return <ServiceLanding />;
}

export function ServiceBrowsePage({ kind }: { kind: ServiceKind }) {
  return <ServiceLanding kind={kind} />;
}
