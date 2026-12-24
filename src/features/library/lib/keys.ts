/** Builds a flat camelCase i18n key: `k('bucket', 'today')` -> `bucketToday`. */
export function k(prefix: string, id: string): string {
  return prefix + id.charAt(0).toUpperCase() + id.slice(1);
}
