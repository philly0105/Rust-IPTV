/**
 * The arguments of every `services.*` query, built in one place. The data hooks and the boot
 * prefetch (`src/api/bootPrefetch.ts`) both call these, so a request asked for at boot lands under
 * the very key the page reads; a key built two ways would miss the cache and ask twice.
 *
 * Absent fields are left out of the object, never sent as `undefined` or an empty string: an
 * object with `lang: undefined` hashes differently from one without `lang`, and the core reads ''
 * the same as no value. The entry chunk imports this file, so it imports types only.
 */

import type { RpcArgs } from '@/api/transport';
import type { ServiceId, ServiceKind, ServiceTitlesArgs } from '@/api/types';

/** True for a value the query should carry: not undefined, not an empty string. */
function present(value: unknown): boolean {
  return value !== undefined && value !== '';
}

/** A copy of `value` without its absent fields. */
function compact<T extends object>(value: T): T {
  const out: Partial<T> = {};
  for (const key of Object.keys(value) as (keyof T)[]) {
    if (present(value[key])) out[key] = value[key];
  }
  return out as T;
}

/** `services.groups` and `services.myList`: just the service. */
export function serviceArgs(service: ServiceId): RpcArgs<'services.groups'> & RpcArgs<'services.myList'> {
  return { service };
}

/** `services.rows`: the service, the section's kind (Series, Movies) and the tab's language. */
export function serviceRowsArgs(service: ServiceId, kind?: ServiceKind, lang?: string): RpcArgs<'services.rows'> {
  return compact({ service, kind, lang });
}

/** `services.titles`, as given, without absent fields. */
export function serviceTitlesArgs(args: ServiceTitlesArgs): ServiceTitlesArgs {
  return compact(args);
}

/** `services.titles` for one grid page: `args` at the page's offset and size. */
export function serviceTitlesPageArgs(args: ServiceTitlesArgs, pageIndex: number, pageSize: number): ServiceTitlesArgs {
  return compact({ ...args, offset: pageIndex * pageSize, limit: pageSize });
}

/** `services.continueWatching`: the service and, when given, how many entries. */
export function serviceContinueArgs(service: ServiceId, limit?: number): RpcArgs<'services.continueWatching'> {
  return compact({ service, limit });
}
