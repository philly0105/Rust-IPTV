import { SERVICE_IDS, SERVICE_NAMES } from '@/api/types';
import { plainChannelName } from '@/lib/channelName';

import { sectionlessCategoryName } from './categoryName';
import type { VodKind } from './paging';

const plain = (name: string) => name.trim().toLowerCase();
const NAMES = /* @__PURE__ */ new Map(/* @__PURE__ */ SERVICE_IDS.map((id) => [plain(SERVICE_NAMES[id]), SERVICE_NAMES[id]]));

/**
 * The streaming service a group is named after ("Movies | HBO Max" is HBO Max), for the line of facts
 * about a title in it. Only a group that is called just that: a guess would be a false fact.
 */
export function serviceOfCategory(name: string | undefined, kind: VodKind): string | undefined {
  return name ? NAMES.get(plain(plainChannelName(sectionlessCategoryName(name, kind), true))) : undefined;
}
