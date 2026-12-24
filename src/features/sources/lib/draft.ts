/**
 * Form model for the Add / Edit source dialogs and the pure conversion into
 * the exact `sources.add` / `sources.update` payloads.
 */

import type { SourcePatch, SourcesAddArgs, M3uAddInput } from '@/api/rpc';
import type {
  CatchupOverride,
  CatchupOverrideType,
  M3uOrigin,
  M3uSourceConfig,
  RequestHeaders,
  Source,
  SourceKind,
  StalkerSourceConfig,
  XtreamSourceConfig,
} from '@/api/types';

import { baseName } from './files';
import {
  checkHeaderValue,
  checkHttpUrl,
  checkOrigin,
  normalizeMac,
  normalizeXtreamServer,
  suggestName,
} from './validate';

export interface HeadersDraft {
  userAgent: string;
  referrer: string;
  origin: string;
}

export interface M3uDraft {
  origin: M3uOrigin;
  url: string;
  /** Desktop: absolute path chosen through the native dialog. */
  filePath: string;
  /** Web: text read from an `<input type=file>`; `fileName` is for display. */
  fileText: string;
  fileName: string;
  text: string;
  headers: HeadersDraft;
  /** Catch-up override for every live channel (edit dialog only). */
  catchup: CatchupDraft;
}

/** Catch-up override fields: `type` '' keeps what the playlist says. `days` is the raw input. */
export interface CatchupDraft {
  type: CatchupOverrideType | '';
  template: string;
  days: string;
}

export const CATCHUP_OVERRIDE_TYPES: readonly CatchupOverrideType[] = ['default', 'append', 'shift', 'flussonic', 'xc', 'none'];
/** Same limits as core (`catchup::m3u::validate_override`). */
export const CATCHUP_TEMPLATE_MAX = 2048;
export const CATCHUP_DAYS_MAX = 366;

export const emptyCatchup = (): CatchupDraft => ({ type: '', template: '', days: '' });

export function catchupDraftFrom(o: CatchupOverride | undefined): CatchupDraft {
  if (!o) return emptyCatchup();
  return { type: o.type, template: o.template ?? '', days: o.days ? String(o.days) : '' };
}

/**
 * The stored override for a draft, or `undefined` for "playlist default". `none` carries
 * nothing else. Errors land on `m3u.catchup.template` / `m3u.catchup.days`.
 */
export function buildCatchupOverride(d: CatchupDraft, errors: DraftErrors): CatchupOverride | undefined {
  if (d.type === '') return undefined;
  if (d.type === 'none') return { type: 'none' };
  const out: CatchupOverride = { type: d.type };
  const template = d.template.trim();
  if (template) {
    // eslint-disable-next-line no-control-regex
    if (template.length > CATCHUP_TEMPLATE_MAX || /[\u0000-\u001f\u007f]/.test(template)) errors['m3u.catchup.template'] = 'errorCatchupTemplate';
    else out.template = template;
  }
  const days = d.days.trim();
  if (days) {
    const n = Number(days);
    if (!Number.isInteger(n) || n < 1 || n > CATCHUP_DAYS_MAX) errors['m3u.catchup.days'] = 'errorCatchupDays';
    else out.days = n;
  }
  return out;
}

export interface XtreamDraft {
  serverUrl: string;
  username: string;
  password: string;
  headers: HeadersDraft;
}

export interface StalkerDraft {
  portalUrl: string;
  macAddress: string;
  isFullPortal: boolean;
  username: string;
  password: string;
  headers: HeadersDraft;
  serialNumber: string;
  deviceId1: string;
  deviceId2: string;
  signature1: string;
  signature2: string;
}

export interface SourceDraft {
  kind: SourceKind;
  name: string;
  autoRefresh: boolean;
  m3u: M3uDraft;
  xtream: XtreamDraft;
  stalker: StalkerDraft;
}

/** Field path -> i18n key in the `sources` namespace. */
export type DraftErrors = Partial<Record<string, string>>;

export const emptyHeaders = (): HeadersDraft => ({ userAgent: '', referrer: '', origin: '' });

export function emptyDraft(kind: SourceKind = 'm3u'): SourceDraft {
  return {
    kind,
    name: '',
    // On for URL playlists and accounts; buildAddArgs turns it off for pasted or uploaded text.
    autoRefresh: true,
    m3u: { origin: 'url', url: '', filePath: '', fileText: '', fileName: '', text: '', headers: emptyHeaders(), catchup: emptyCatchup() },
    xtream: { serverUrl: '', username: '', password: '', headers: emptyHeaders() },
    stalker: {
      portalUrl: '',
      macAddress: '',
      isFullPortal: false,
      username: '',
      password: '',
      headers: emptyHeaders(),
      serialNumber: '',
      deviceId1: '',
      deviceId2: '',
      signature1: '',
      signature2: '',
    },
  };
}

function headersDraftFrom(h: RequestHeaders | undefined): HeadersDraft {
  return { userAgent: h?.userAgent ?? '', referrer: h?.referrer ?? '', origin: h?.origin ?? '' };
}

/** Builds an edit draft from a stored source. Secrets are kept as stored. */
export function draftFromSource(s: Source): SourceDraft {
  const d = emptyDraft(s.kind);
  d.name = s.name;
  d.autoRefresh = s.autoRefresh;
  if (s.m3u) {
    d.m3u = {
      ...d.m3u,
      origin: s.m3u.origin,
      url: s.m3u.url ?? '',
      filePath: s.m3u.filePath ?? '',
      headers: headersDraftFrom(s.m3u.headers),
      catchup: catchupDraftFrom(s.m3u.catchup),
    };
  }
  if (s.xtream) {
    const x = s.xtream;
    d.xtream = { serverUrl: x.serverUrl, username: x.username, password: x.password, headers: headersDraftFrom(x.headers) };
  }
  if (s.stalker) {
    const st = s.stalker;
    d.stalker = {
      portalUrl: st.portalUrl,
      macAddress: st.macAddress,
      isFullPortal: st.isFullPortal,
      username: st.username ?? '',
      password: st.password ?? '',
      headers: headersDraftFrom(st.headers),
      serialNumber: st.serialNumber ?? '',
      deviceId1: st.deviceId1 ?? '',
      deviceId2: st.deviceId2 ?? '',
      signature1: st.signature1 ?? '',
      signature2: st.signature2 ?? '',
    };
  }
  return d;
}

/** Only non-empty trimmed header values; validation errors go into `errors`. */
function buildHeaders(h: HeadersDraft, prefix: string, errors: DraftErrors): RequestHeaders {
  const out: RequestHeaders = {};
  const ua = h.userAgent.trim();
  const ref = h.referrer.trim();
  const origin = h.origin.trim();
  const uaErr = checkHeaderValue(ua);
  if (uaErr) errors[`${prefix}.userAgent`] = uaErr;
  else if (ua) out.userAgent = ua;
  if (ref) {
    const r = checkHttpUrl(ref);
    if (!r.ok) errors[`${prefix}.referrer`] = 'errorReferrer';
    else out.referrer = ref;
  }
  const oErr = checkOrigin(origin);
  if (oErr) errors[`${prefix}.origin`] = oErr;
  else if (origin) out.origin = origin.replace(/\/$/, '');
  return out;
}

/** Structural equality that ignores key order and treats missing, empty-string and empty-object the same. */
export function sameConfig(a: unknown, b: unknown): boolean {
  const norm = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(norm);
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(v).sort()) {
        const val = (v as Record<string, unknown>)[k];
        if (val === undefined || val === null || val === '') continue;
        const n = norm(val);
        if (n && typeof n === 'object' && !Array.isArray(n) && Object.keys(n).length === 0) continue;
        out[k] = n;
      }
      return out;
    }
    return v;
  };
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

const hasAny = (h: RequestHeaders): boolean => Object.keys(h).length > 0;

/** Removes line breaks a paste can carry; keeps inner spaces. */
const clean = (v: string): string => v.replace(/[\r\n]+/g, '').trim();
const cleanSecret = (v: string): string => v.replace(/[\r\n]+/g, '');

export interface BuildContext {
  isDesktop: boolean;
}

const looksLikeM3u = (text: string): boolean => /#EXT(M3U|INF)/i.test(text) || /^https?:\/\//im.test(text);

function buildM3u(d: M3uDraft, ctx: BuildContext, errors: DraftErrors): M3uAddInput | undefined {
  const headers = buildHeaders(d.headers, 'm3u.headers', errors);
  const withHeaders = (o: M3uAddInput): M3uAddInput => (hasAny(headers) ? { ...o, headers } : o);
  switch (d.origin) {
    case 'url': {
      const r = checkHttpUrl(d.url);
      if (!r.ok) {
        errors['m3u.url'] = r.error;
        return undefined;
      }
      return withHeaders({ origin: 'url', url: r.url });
    }
    case 'file': {
      // Desktop: the core reads the file by path. Web: the server cannot see the
      // browser's disk, so the file's text is sent with origin 'text'.
      if (ctx.isDesktop && d.filePath) return withHeaders({ origin: 'file', filePath: d.filePath });
      if (d.fileText) return withHeaders({ origin: 'text', text: d.fileText });
      errors['m3u.file'] = 'errorFileRequired';
      return undefined;
    }
    case 'text': {
      if (!d.text.trim()) {
        errors['m3u.text'] = 'errorRequired';
        return undefined;
      }
      if (!looksLikeM3u(d.text)) {
        errors['m3u.text'] = 'errorNotM3u';
        return undefined;
      }
      return withHeaders({ origin: 'text', text: d.text });
    }
  }
}

function buildXtream(d: XtreamDraft, errors: DraftErrors): XtreamSourceConfig | undefined {
  const server = normalizeXtreamServer(d.serverUrl);
  if (!server.ok) errors['xtream.serverUrl'] = server.error;
  const username = clean(d.username);
  if (!username) errors['xtream.username'] = 'errorRequired';
  const password = cleanSecret(d.password);
  if (!password) errors['xtream.password'] = 'errorRequired';
  const headers = buildHeaders(d.headers, 'xtream.headers', errors);
  if (!server.ok || !username || !password) return undefined;
  const cfg: XtreamSourceConfig = { serverUrl: server.url, username, password };
  if (hasAny(headers)) cfg.headers = headers;
  return cfg;
}

function buildStalker(d: StalkerDraft, errors: DraftErrors, grandfatheredMac?: string): StalkerSourceConfig | undefined {
  const portal = checkHttpUrl(d.portalUrl);
  if (!portal.ok) errors['stalker.portalUrl'] = portal.error;
  let mac: string | null = null;
  if (!d.macAddress.trim()) errors['stalker.macAddress'] = 'errorRequired';
  else if (grandfatheredMac !== undefined && d.macAddress === grandfatheredMac) mac = grandfatheredMac;
  else {
    mac = normalizeMac(d.macAddress);
    if (!mac) errors['stalker.macAddress'] = 'errorMac';
  }
  const headers = buildHeaders(d.headers, 'stalker.headers', errors);
  if (!portal.ok || !mac) return undefined;
  const cfg: StalkerSourceConfig = { portalUrl: portal.url, macAddress: mac, isFullPortal: d.isFullPortal, headers };
  const optional = {
    username: clean(d.username),
    password: cleanSecret(d.password),
    serialNumber: clean(d.serialNumber),
    deviceId1: clean(d.deviceId1),
    deviceId2: clean(d.deviceId2),
    signature1: clean(d.signature1),
    signature2: clean(d.signature2),
  } as const;
  for (const [k, v] of Object.entries(optional) as [keyof typeof optional, string][]) {
    if (v) cfg[k] = v;
  }
  return cfg;
}

export type BuildResult<T> = { ok: true; value: T; errors: DraftErrors } | { ok: false; errors: DraftErrors };

/** Validates a draft and produces the exact `sources.add` args. */
export function buildAddArgs(draft: SourceDraft, ctx: BuildContext): BuildResult<SourcesAddArgs> {
  const errors: DraftErrors = {};
  const name = clean(draft.name);
  if (!name) errors.name = 'errorRequired';
  else if (name.length > 120) errors.name = 'errorNameTooLong';

  const args: SourcesAddArgs = { kind: draft.kind, name, autoRefresh: draft.autoRefresh };
  if (draft.kind === 'm3u') {
    const m3u = buildM3u(draft.m3u, ctx, errors);
    if (m3u) {
      args.m3u = m3u;
      // Pasted or uploaded text has nothing to refetch.
      if (m3u.origin === 'text') args.autoRefresh = false;
    }
  } else if (draft.kind === 'xtream') {
    const x = buildXtream(draft.xtream, errors);
    if (x) args.xtream = x;
  } else {
    const s = buildStalker(draft.stalker, errors);
    if (s) args.stalker = s;
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: args, errors };
}

/** Connection config only (for `xtream.test` / `stalker.test`). */
export function buildXtreamConfig(d: XtreamDraft): BuildResult<XtreamSourceConfig> {
  const errors: DraftErrors = {};
  const v = buildXtream(d, errors);
  return v ? { ok: true, value: v, errors } : { ok: false, errors };
}

export function buildStalkerConfig(d: StalkerDraft, grandfatheredMac?: string): BuildResult<StalkerSourceConfig> {
  const errors: DraftErrors = {};
  const v = buildStalker(d, errors, grandfatheredMac);
  return v && Object.keys(errors).length === 0 ? { ok: true, value: v, errors } : { ok: false, errors };
}

/**
 * Validates an edit and produces the `sources.update` patch containing only
 * what changed. A stored MAC that predates validation stays accepted verbatim.
 */
export function buildUpdatePatch(source: Source, draft: SourceDraft, ctx: BuildContext): BuildResult<SourcePatch> {
  const errors: DraftErrors = {};
  const patch: SourcePatch = {};
  const name = clean(draft.name);
  if (!name) errors.name = 'errorRequired';
  else if (name.length > 120) errors.name = 'errorNameTooLong';
  else if (name !== source.name) patch.name = name;
  if (draft.autoRefresh !== source.autoRefresh) patch.autoRefresh = draft.autoRefresh;

  if (source.kind === 'm3u' && source.m3u) {
    const headers = buildHeaders(draft.m3u.headers, 'm3u.headers', errors);
    const next: M3uSourceConfig = { ...source.m3u, headers };
    if (source.m3u.origin === 'url') {
      const r = checkHttpUrl(draft.m3u.url);
      if (!r.ok) errors['m3u.url'] = r.error;
      else next.url = r.url;
    } else if (source.m3u.origin === 'file' && ctx.isDesktop && draft.m3u.filePath) {
      next.filePath = draft.m3u.filePath;
    } else if (source.m3u.origin === 'text') {
      // New text or a new file replaces a pasted or uploaded playlist; empty keeps it.
      const fromFile = draft.m3u.fileText !== '';
      const text = fromFile ? draft.m3u.fileText : draft.m3u.text;
      if (text.trim()) {
        if (!looksLikeM3u(text)) errors[fromFile ? 'm3u.file' : 'm3u.text'] = 'errorNotM3u';
        else patch.text = text;
      }
    }
    const catchup = buildCatchupOverride(draft.m3u.catchup, errors);
    if (catchup) next.catchup = catchup;
    else delete next.catchup;
    if (!sameConfig(next, source.m3u)) patch.m3u = next;
  } else if (source.kind === 'xtream') {
    const x = buildXtream(draft.xtream, errors);
    if (x && !sameConfig(x, source.xtream)) patch.xtream = x;
  } else if (source.kind === 'stalker') {
    const s = buildStalker(draft.stalker, errors, source.stalker?.macAddress);
    if (s && !sameConfig(s, source.stalker)) patch.stalker = s;
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: patch, errors };
}

/** Value behind an error path (`xtream.serverUrl`, `m3u.headers.origin`, `name`); `m3u.file` covers both file fields. */
function valueAt(draft: SourceDraft, path: string): unknown {
  if (path === 'm3u.file') return `${draft.m3u.filePath}\u0000${draft.m3u.fileText}`;
  let cur: unknown = draft;
  for (const part of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

/**
 * Drops the errors whose field the user just changed, so an inline message does not
 * linger while the value is being corrected. Returns `errors` itself when nothing changed.
 */
export function clearChangedErrors(prev: SourceDraft, next: SourceDraft, errors: DraftErrors): DraftErrors {
  let out: DraftErrors | null = null;
  for (const path of Object.keys(errors)) {
    if (valueAt(prev, path) === valueAt(next, path)) continue;
    out ??= { ...errors };
    delete out[path];
  }
  return out ?? errors;
}

/**
 * Error for one field when the user leaves it. Empty values stay quiet (tabbing through
 * an empty form shows nothing); required fields are checked on submit.
 */
export function blurError(draft: SourceDraft, path: string, grandfatheredMac?: string): string | null {
  const raw = valueAt(draft, path);
  if (typeof raw !== 'string' || !raw.trim()) return null;
  if (path === 'stalker.macAddress' && grandfatheredMac !== undefined && raw === grandfatheredMac) return null;
  switch (path) {
    case 'm3u.url':
    case 'stalker.portalUrl': {
      const r = checkHttpUrl(raw);
      return r.ok ? null : r.error;
    }
    case 'xtream.serverUrl': {
      const r = normalizeXtreamServer(raw);
      return r.ok ? null : r.error;
    }
    case 'stalker.macAddress':
      return normalizeMac(raw) ? null : 'errorMac';
    default:
      return null;
  }
}

/** Sets or clears one field's error, keeping identity when nothing changes. */
export function withFieldError(errors: DraftErrors, path: string, error: string | null): DraftErrors {
  if ((errors[path] ?? null) === error) return errors;
  const out = { ...errors };
  if (error) out[path] = error;
  else delete out[path];
  return out;
}

/**
 * True when the patch changes how the catalog is fetched (a refresh is advisable). Pass the
 * source as it was before the edit: M3U request headers apply at play time, so a header-only
 * edit needs no refresh, and a pasted playlist (`origin: 'text'`) refreshes only for new text.
 */
export function patchNeedsRefresh(patch: SourcePatch, before?: Pick<Source, 'm3u'>): boolean {
  if (patch.xtream !== undefined || patch.stalker !== undefined || patch.text !== undefined) return true;
  const m3u = patch.m3u;
  if (m3u === undefined) return false;
  if ((m3u.origin ?? before?.m3u?.origin) === 'text') return false;
  if (!before?.m3u) return true;
  // The catch-up override applies when channels are read, so it needs no refresh either.
  return !sameConfig({ ...m3u, headers: undefined, catchup: undefined }, { ...before.m3u, headers: undefined, catchup: undefined });
}

/**
 * The name an add uses when the optional Name field is left empty: the one the current address or
 * file suggests, or `pasted` for a pasted playlist, which has neither. A name another source already
 * has (`taken`, any case) gets the first free number, "sports (2)", so the rail never lists two
 * sources that read the same.
 */
export function defaultName(d: SourceDraft, pasted: string, taken: readonly string[] = []): string {
  const name =
    d.kind === 'xtream'
      ? suggestName(d.xtream.serverUrl)
      : d.kind === 'stalker'
        ? suggestName(d.stalker.portalUrl)
        : d.m3u.origin === 'url'
          ? suggestName(d.m3u.url)
          : d.m3u.origin === 'file'
            ? baseName(d.m3u.filePath || d.m3u.fileName).replace(/\.(m3u8?|txt)$/i, '')
            : pasted;
  const used = new Set(taken.map((n) => n.trim().toLocaleLowerCase()));
  if (!name || !used.has(name.toLocaleLowerCase())) return name;
  let n = 2;
  while (used.has(`${name} (${n})`.toLocaleLowerCase())) n++;
  return `${name} (${n})`;
}
