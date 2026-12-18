import type { ReactElement } from 'react';

import { isServiceId, type ServiceId } from '@/api/types';
import { referenceBrand } from '../../services/_default/brand';
import type { ServiceBrand } from '../theme';

/*
 * Every look's brand.tsx, bundled with the streaming chunk: the tab strip needs each wordmark at
 * once, and a brand file is a few hundred bytes of SVG paths. Folders appear one at a time as look
 * builders land them, so any of them may be missing or half written.
 */
const BRAND_MODULES = import.meta.glob<{ brand?: unknown }>(['../../services/*/brand.tsx', '!../../services/_default/brand.tsx'], {
  eager: true,
});

const HEX = /^#[0-9a-f]{6}$/i;

/** True when `value` is a usable brand for `id`; a half-built file falls back instead of crashing the strip. */
export function isBrandFor(value: unknown, id: ServiceId): value is ServiceBrand {
  if (typeof value !== 'object' || value === null) return false;
  const b = value as Partial<Record<keyof ServiceBrand, unknown>>;
  return (
    b.id === id &&
    typeof b.name === 'string' &&
    typeof b.color === 'string' &&
    HEX.test(b.color) &&
    typeof b.ink === 'string' &&
    HEX.test(b.ink) &&
    typeof b.Wordmark === 'function' &&
    (b.Mark === undefined || typeof b.Mark === 'function')
  );
}

/** The folder name of a glob key such as `../../services/netflix/brand.tsx`. */
export function folderOf(path: string): string {
  const parts = path.split('/');
  return parts[parts.length - 2] ?? '';
}

const BRANDS = new Map<ServiceId, ServiceBrand>();
for (const [path, mod] of Object.entries(BRAND_MODULES)) {
  const id = folderOf(path);
  if (isServiceId(id) && isBrandFor(mod.brand, id)) BRANDS.set(id, mod.brand);
}

/** The brand of a service: its own `brand.tsx` when the look exists, else a plain-text brand built from SERVICE_NAMES. Synchronous. */
export function serviceBrand(id: ServiceId): ServiceBrand {
  return BRANDS.get(id) ?? referenceBrand(id);
}

/** True when the service has a brand file of its own (not the plain-text fallback). */
export function hasOwnBrand(id: ServiceId): boolean {
  return BRANDS.has(id);
}

export interface ServiceWordmarkProps {
  id: ServiceId;
  /** The compact Mark, for narrow tabs. */
  compact?: boolean;
  className?: string;
  /** Accessible name; omit when the mark sits beside visible text. */
  title?: string;
}

/** The wordmark of a service (Mark when `compact`). */
export function ServiceWordmark({ id, compact = false, className, title }: ServiceWordmarkProps): ReactElement {
  const brand = serviceBrand(id);
  const Mark = (compact ? brand.Mark : undefined) ?? brand.Wordmark;
  return <Mark className={className} title={title} />;
}
