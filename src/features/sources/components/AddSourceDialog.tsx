import { CircleAlert, LoaderCircle, PencilLine } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { invalidate, useRpcQuery } from '@/api/query';
import type { SourcesAddArgs } from '@/api/rpc';
import { RpcError, isDesktop, rpc, rpcRaw } from '@/api/transport';
import type { Source, SourceKind } from '@/api/types';
import { useStable } from '@/features/live/guide/useStable';

import { formatList, intlLocale, numberFormat } from '@/lib/intl';
import { sourceHomePath } from '@/shell/railLinks';
import { Button, Dialog, Input, Tabs, Toggle, cn, useToast } from '@/ui';
import {
  blurError,
  buildAddArgs,
  buildUpdatePatch,
  clearChangedErrors,
  defaultName,
  emptyDraft,
  withFieldError,
  type DraftErrors,
  type HeadersDraft,
  type SourceDraft,
} from '../lib/draft';
import { enabledEpgUrls, refreshGuides, useGuideProgressFeed } from '../lib/epgRefresh';
import { claimImportErrors, duplicateSourceId, duplicateSourceName, failedSourceId, fieldForError, nextStepKey, summaryKey } from '../lib/errors';
import {
  beginImport,
  cancelImport,
  useImportProgressFeed,
  useImportProgressStore,
  useNewSourceProgress,
  useSourceProgress,
  wasCancelled,
} from '../lib/progress';
import { flushPendingRemovals, isRemovalPending, removeOnUnload, scheduleRemoval } from '../lib/pendingRemoval';
import { redactText } from '../lib/redact';
import { SOURCE_ERROR_KEYS, classifySourceError } from '../lib/sourceError';
import { useFocusInvalid } from '../lib/useFocusInvalid';
import { useAutoRefreshHint } from '../lib/useAutoRefreshHint';
import { useNextFrame } from '../lib/useNextFrame';
import { usePasteBox } from '../lib/usePasteBox';
import { checkHttpUrl, displayHost, parseXtreamLink, suggestName } from '../lib/validate';
import { sameDraft, useDiscardGuard } from './DiscardGuard';
import { Field } from './Field';
import { HeadersFields } from './HeadersFields';
import { ImportProgressView } from './ImportProgressView';
import { M3uForm } from './M3uForm';
import { FORM_NOTE, TechnicalDetails } from './parts';
import { ChooseFileButton, PasteField } from './PasteField';
import { StalkerForm } from './StalkerForm';
import { XtreamForm } from './XtreamForm';

export interface AddSourceInitial {
  kind?: SourceKind;
  /** Prefills the M3U URL, or the Xtream fields when it is a `get.php` link. */
  url?: string;
  name?: string;
  /**
   * The form as the page's paste box filled it in. It holds a login, so it is passed on as an
   * object, never written into a link.
   */
  draft?: SourceDraft;
  /** Adds `draft` at once: the dialog opens on the import, and shows the form only if that fails. */
  start?: boolean;
}

/** Asked for nothing in particular, the dialog starts with the box for whatever the provider sent. */
const startsWithPaste = (initial: AddSourceInitial | undefined): boolean => !initial?.kind && !initial?.url && !initial?.draft;

/**
 * Draft for an initial request (deep link / onboarding tile). With no kind, an address opens as
 * the playlist it most likely is, and a bare form opens on Xtream, the most common kind (the one
 * the empty Sources page puts first).
 */
export function initialDraft(initial: AddSourceInitial | undefined): SourceDraft {
  if (initial?.draft) return initial.draft;
  const url = initial?.url?.trim() ?? '';
  const xt = url ? parseXtreamLink(url) : null;
  if (xt && (initial?.kind === undefined || initial.kind === 'xtream')) {
    const d = emptyDraft('xtream');
    d.xtream = { ...d.xtream, ...xt };
    d.name = initial?.name ?? suggestName(xt.serverUrl);
    return d;
  }
  const kind = initial?.kind ?? (url ? 'm3u' : 'xtream');
  const d = emptyDraft(kind);
  if (url) {
    if (kind === 'm3u') d.m3u.url = url;
    else if (kind === 'xtream') d.xtream.serverUrl = url;
    else d.stalker.portalUrl = url;
    d.name = suggestName(url);
  }
  if (initial?.name) d.name = initial.name;
  return d;
}

/** Host a draft's import contacts, for the progress line; none for a file or pasted playlist. */
export function draftHost(d: SourceDraft): string | undefined {
  const raw = d.kind === 'm3u' ? (d.m3u.origin === 'url' ? d.m3u.url : '') : d.kind === 'xtream' ? d.xtream.serverUrl : d.stalker.portalUrl;
  const check = checkHttpUrl(raw);
  return check.ok ? displayHost(check.url) : undefined;
}

/** The kind's name, for the import heading while the source has no name yet. */
const KIND_NAME: Record<SourceKind, string> = { m3u: 'kindM3u', xtream: 'kindXtream', stalker: 'kindStalker' };

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function AddSourceDialog({
  open,
  onClose,
  initial,
  onAdded,
}: {
  open: boolean;
  onClose: () => void;
  initial?: AddSourceInitial;
  /** `first`: the list was empty when the add started (SS-6: the host opens the new source). */
  onAdded?: (source: Source, first: boolean) => void;
}) {
  const { t, i18n } = useTranslation('sources');
  const navigate = useNavigate();
  const { toast } = useToast();
  useImportProgressFeed();
  useGuideProgressFeed();
  const refreshHint = useAutoRefreshHint();

  const [draft, setDraft] = useState<SourceDraft>(() => initialDraft(initial));
  const [pasting, setPasting] = useState(() => startsWithPaste(initial));
  const box = usePasteBox();
  const pasteRef = useRef<HTMLTextAreaElement>(null);
  const [errors, setErrors] = useState<DraftErrors>({});
  const [nameTouched, setNameTouched] = useState(Boolean(initial?.name));
  const [submitting, setSubmitting] = useState(Boolean(initial?.start));
  const [startedAt, setStartedAt] = useState<number | null>(null);
  // Source ids that existed when the submit started. The live list would absorb the new source as soon as
  // `sources.list` refetches mid-import, and the dialog would lose its progress and Cancel button.
  const [idsAtSubmit, setIdsAtSubmit] = useState<readonly string[]>([]);
  const [submitError, setSubmitError] = useState<RpcError | null>(null);
  // Set once `sources.add` created a source whose import failed. Further submits retry that source
  // (update + re-import, or replace it when the kind or origin changed) instead of adding another.
  const [failed, setFailed] = useState<{ id: string; name: string } | null>(null);
  // The last submit's import was cancelled (C8); shows the cancelled note until the next submit.
  const [cancelled, setCancelled] = useState(false);
  // Source whose import the user asked to stop, so the rejection that follows reads as the cancel.
  const cancelIdRef = useRef<string | null>(null);
  const bodyRef = useRef<HTMLFormElement>(null);
  const cancelledRef = useRef<HTMLDivElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const scrollFrame = useNextFrame();
  /**
   * Bumped whenever the dialog opens, closes or unmounts. A submit left running by "Close, keep
   * importing" finishes in the background (the source card shows it), but once its opening is
   * over it no longer drives this form, and never closes the dialog the user opened since.
   */
  const runRef = useRef(0);
  /**
   * Import errors this dialog reports itself, so the shell does not toast them as well:
   * the source a failed add left behind, and, from the first submit until one succeeds,
   * any source that was not in the list when it started (the one `sources.add` creates).
   */
  const claimRef = useRef<{ failedId: string | null; knownAtSubmit: Set<string> | null }>({ failedId: null, knownAtSubmit: null });

  // Reset whenever the dialog opens with a (possibly new) initial request. The state resets while
  // rendering, so the form is the requested kind on the dialog's first open render: the Dialog
  // focuses that kind's address field. Reset in an effect, a host that keeps the dialog mounted
  // (the Sources page) had the previous kind's field focused, then unmounted, and focus fell to
  // <body>, out of reach of Escape and the focus trap.
  const { kind: askedKind, url: askedUrl, name: askedName, draft: givenDraft, start = false } = initial ?? {};
  // The request as one object, compared by identity: the login a draft holds never becomes a string.
  const request = useMemo(() => ({ askedKind, askedUrl, askedName, givenDraft, start }), [askedKind, askedUrl, askedName, givenDraft, start]);
  const [openedFor, setOpenedFor] = useState<object | null>(open ? request : null);
  if (open && openedFor !== request) {
    setOpenedFor(request);
    setDraft(initialDraft(initial));
    setPasting(startsWithPaste(initial));
    box.clear();
    setErrors({});
    setNameTouched(Boolean(initial?.name));
    setSubmitting(start);
    setSubmitError(null);
    setStartedAt(null);
    setIdsAtSubmit([]);
    setFailed(null);
    setCancelled(false);
  } else if (!open && openedFor !== null) {
    setOpenedFor(null);
  }
  useEffect(
    () => () => {
      runRef.current += 1;
    },
    [open, request],
  );
  useEffect(() => {
    if (!open) return;
    cancelIdRef.current = null;
    claimRef.current = { failedId: null, knownAtSubmit: null };
  }, [open, request]);

  useEffect(() => {
    if (!open) return;
    return claimImportErrors((id) => {
      const c = claimRef.current;
      return id === c.failedId || (c.knownAtSubmit !== null && !c.knownAtSubmit.has(id));
    });
  }, [open]);

  const sources = useRpcQuery('sources.list', undefined, { enabled: open });
  const knownIds = useMemo(() => (sources.data ?? []).map((s) => s.id), [sources.data]);
  // Names the default name must not repeat: not the failed source a retry reuses, nor, while an add
  // runs, the source it just created (the list refetches mid-import).
  const takenNames = useMemo(
    () => (sources.data ?? []).filter((s) => s.id !== failed?.id && (!submitting || idsAtSubmit.includes(s.id))).map((s) => s.name),
    [sources.data, failed?.id, submitting, idsAtSubmit],
  );
  const newProgress = useNewSourceProgress(idsAtSubmit, startedAt);
  const retryProgress = useSourceProgress(failed?.id);
  const progress = failed ? retryProgress : newProgress;
  const cancellingImport = useImportProgressStore((s) => (progress ? s.cancelling[progress.sourceId] === true : false));

  const onCancelImport = () => {
    const id = progress?.sourceId;
    if (!id) return;
    cancelIdRef.current = id;
    cancelImport(id).catch((e: unknown) => {
      cancelIdRef.current = null;
      toast({ variant: 'error', title: t('cancelFailed'), description: t(summaryKey(RpcError.from(e))) });
    });
  };

  // An inline error goes away as soon as the user edits its field.
  const prevDraft = useRef(draft);
  useEffect(() => {
    const prev = prevDraft.current;
    prevDraft.current = draft;
    if (prev !== draft) setErrors((e) => clearChangedErrors(prev, draft, e));
  }, [draft]);
  // When a run ends, the progress view (and the Cancel button that may hold focus) unmounts and focus
  // falls to <body>, outside the dialog, where Escape and Tab no longer reach it. Put it back inside:
  // on the cancelled notice, the error, or the submit button. A field the error points at wins (the
  // focusFirstInvalid effect below runs after this one, in the same commit).
  const wasSubmitting = useRef(false);
  useEffect(() => {
    const ended = wasSubmitting.current && !submitting;
    wasSubmitting.current = submitting;
    if (!ended) return;
    const panel = bodyRef.current?.closest<HTMLElement>('[role="dialog"]');
    if (!panel || panel.contains(document.activeElement)) return;
    const target = cancelledRef.current ?? errorRef.current ?? panel.querySelector<HTMLElement>('[data-testid="add-source-submit"]') ?? panel;
    target.focus({ preventScroll: true });
  }, [submitting]);

  // On a short window the progress (and its Cancel) sits below the fold: bring it into view as the run starts.
  // Enter in a field starts the run, and the fields step aside: focus goes to the progress rather
  // than fall to <body>, out of reach of Escape and the focus trap.
  useEffect(() => {
    if (!submitting) return;
    const panel = bodyRef.current?.closest<HTMLElement>('[role="dialog"]');
    if (panel && !panel.contains(document.activeElement)) progressRef.current?.focus({ preventScroll: true });
    scrollFrame(() => progressRef.current?.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' }));
  }, [submitting, scrollFrame]);

  const onFieldBlur = (path: string) => setErrors((e) => withFieldError(e, path, blurError(draft, path)));

  // A kind picked with the pointer moves focus to its address field, the one the user came to
  // fill (SS-2). Arrow keys keep focus on the tabs, so the kinds stay one keypress apart.
  const pointerPick = useRef(false);
  const focusFrame = useNextFrame();
  const setKind = (kind: SourceKind) => {
    setDraft((d) => ({ ...d, kind }));
    setErrors({});
    setSubmitError(null);
    if (pointerPick.current) {
      pointerPick.current = false;
      focusFrame(() => bodyRef.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus());
    }
  };

  // After the render that marks the field and re-enables the form, not a frame later (L3-app-9).
  const focusFirstInvalid = useFocusInvalid(bodyRef, submitting);

  // The source a failed add left behind goes when the dialog closes (discardFailed). A reload or a
  // closed window ends the dialog without that, and the broken entry stayed in the list (L3-app-5).
  const failedId = failed?.id;
  useEffect(() => {
    if (!open || submitting || !failedId) return;
    return removeOnUnload(failedId);
  }, [open, submitting, failedId]);

  /**
   * `afterFlush`: the second try once a pending removal of the duplicated source went through.
   * `form`: what to add when the state does not hold it yet (the paste box handing over).
   */
  const submit = async (afterFlush = false, form = draft) => {
    const run = runRef.current;
    const live = () => run === runRef.current;
    setSubmitError(null);
    setCancelled(false);
    cancelIdRef.current = null;
    const named = form.name.trim() ? form : { ...form, name: defaultName(form, t('originPasted'), takenNames) };
    const built = buildAddArgs(named, { isDesktop });
    // An empty Name is optional: it takes the address's name. With no address yet there is none to
    // take, and the address's own error already says what is missing, so Name is not marked too.
    const { name: nameError, ...otherErrors } = built.errors;
    const nameFromAddress = !form.name.trim() && nameError === 'errorRequired' && Object.keys(otherErrors).length > 0;
    setErrors(nameFromAddress ? otherErrors : built.errors);
    if (!built.ok) {
      setSubmitting(false);
      focusFirstInvalid();
      return;
    }
    setSubmitting(true);
    setStartedAt(Date.now());
    setIdsAtSubmit(knownIds);
    claimRef.current.knownAtSubmit ??= new Set(knownIds);
    try {
      const source = failed ? await retry(failed.id, named, built.value, live) : await rpc('sources.add', built.value);
      if (!source) {
        if (live()) focusFirstInvalid();
        return;
      }
      // Load the guide right away (playlist url-tvg, Xtream xmltv.php). It runs in the
      // background; the source card shows its progress.
      const guides = enabledEpgUrls(source.epg);
      if (guides.length > 0) void refreshGuides(guides);
      await Promise.all([invalidate('sources.'), invalidate('catalog.'), invalidate('epg.')]);
      // What arrived, per kind (radio included, as on the progress bar): "109 channels, 20 movies
      // and 3 series" says whether the channels came, which an item total did not.
      const radio = source.radioCount ?? 0;
      const counts =
        formatList(
          [
            source.channelCount > 0 && t('shell:countChannels', { count: source.channelCount }),
            radio > 0 && t('live:stationCount', { count: radio, formatted: numberFormat(intlLocale(i18n.language)).format(radio) }),
            source.movieCount > 0 && t('shell:countMovies', { count: source.movieCount }),
            source.seriesCount > 0 && t('shell:countSeries', { count: source.seriesCount }),
          ],
          i18n.language,
        ) || t('shell:countChannels', { count: 0 });
      toast({
        variant: 'success',
        title: t('addedTitle', { name: source.name }),
        description: t(guides.length > 0 ? 'addedDescriptionGuide' : 'addedDescription', { counts }),
        // A source without live channels (VOD only) opens on its movies or series.
        action: { label: t('open'), onClick: () => navigate(sourceHomePath(source)) },
      });
      // Closed meanwhile ("Close, keep importing"): the toast is the whole answer.
      if (!live()) return;
      const first = (claimRef.current.knownAtSubmit?.size ?? knownIds.length) === 0;
      claimRef.current = { failedId: null, knownAtSubmit: null };
      onAdded?.(source, first);
      onClose();
    } catch (e) {
      const err = RpcError.from(e);
      if (!live()) {
        // The card shows how the background import ended; the shell toasts a failure no open dialog claims.
        void invalidate('sources.');
        return;
      }
      // The address is already a source: nothing was created, so there is no failed source to keep.
      const duplicate = duplicateSourceId(err);
      if (duplicate) {
        // It is the one the user just removed and can still undo: let the removal finish, then add again.
        if (!afterFlush && isRemovalPending(duplicate)) {
          await flushPendingRemovals();
          if (live()) await submit(true, form);
          return;
        }
        setSubmitError(err);
        return;
      }
      const createdId = failedSourceId(err);
      if (cancelIdRef.current !== null && wasCancelled(cancelIdRef.current, err)) {
        // The user stopped it. A source this submit created has no channels yet: take it away
        // again so Cancel leaves nothing behind. A retried source keeps its earlier state.
        const orphan = failed ? null : (createdId ?? cancelIdRef.current);
        if (orphan) {
          try {
            await rpc('sources.remove', { id: orphan });
          } catch {
            // Gone already, or the backend is unreachable: the list refetch below shows the truth.
          }
          claimRef.current = { failedId: null, knownAtSubmit: null };
        }
        cancelIdRef.current = null;
        setCancelled(true);
        void invalidate('sources.');
        return;
      }
      setSubmitError(err);
      // Point at the field to fix (the login for rejected credentials, the address for a dead server).
      const field = fieldForError(err, built.value.kind, built.value.m3u?.origin);
      if (field) {
        setErrors((prev) => ({ ...prev, [field]: summaryKey(err) }));
        focusFirstInvalid();
      }
      // The core keeps a source whose import failed (with lastError) and names it in the error.
      // Remember it so the next submit retries it rather than adding a duplicate. A transport
      // failure (proxy 504, network blip during a long import) names nothing although the core
      // may already have created the row: look for it among the sources that are new since submit.
      const id = createdId ?? (failed ? null : await adoptCreatedSource(built.value));
      if (!live()) return;
      if (id) claimRef.current.failedId = id;
      if (id) setFailed({ id, name: built.value.name });
      else setFailed((f) => (f ? { ...f, name: built.value.name } : f));
      void invalidate('sources.');
    } finally {
      if (live()) setSubmitting(false);
    }
  };

  // Opened to add what the page's box holds: straight to the import. A tick later, so that the
  // development build, which runs a new effect twice, still adds it once.
  const startNow = useStable(() => void submit());
  useEffect(() => {
    if (!open || !request.start) return;
    const id = setTimeout(startNow, 0);
    return () => clearTimeout(id);
  }, [open, request, startNow]);

  /** From the box to the form, filled in with what the box holds. */
  const enterByHand = () => {
    const found = box.take();
    if (found) setDraft(found);
    setPasting(false);
    focusFrame(() => bodyRef.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus());
  };
  const addPasted = () => {
    const found = box.take();
    if (!found || !box.ready) return;
    setDraft(found);
    setPasting(false);
    void submit(false, found);
  };

  /**
   * Closing the dialog after a failed add takes the source that add left behind with it, so a
   * broken entry never stays in the list (and in every Refresh all) unasked. The toast offers Undo.
   */
  const discardFailed = (f: { id: string; name: string }) => {
    scheduleRemoval({
      id: f.id,
      toast: { variant: 'info', title: t('removedTitle', { name: f.name }), description: t('discardedFailedHint') },
      undoLabel: t('undo'),
      remove: async (call) => {
        try {
          await rpcRaw('sources.remove', { id: f.id }, call);
        } catch (e) {
          if (RpcError.from(e).code !== 'not_found') throw e;
        }
      },
      onRemoved: () => {
        useImportProgressStore.getState().clear(f.id);
        void invalidate('sources.');
      },
      onFailed: (e) => {
        void invalidate('sources.');
        toast({
          variant: 'error',
          title: t('removeFailed', { name: f.name }),
          description: `${t(summaryKey(RpcError.from(e)))} ${t('removeFailedKept')}`,
        });
      },
      onUndone: () => void invalidate('sources.'),
    });
  };

  /** Cancel, Escape or the close button. "Close, keep importing" leaves a running import alone. */
  const dismiss = () => {
    if (!submitting && failed) discardFailed(failed);
    onClose();
  };

  // Typed details (SS-1): anything that differs from the form the dialog opened with. Switching
  // the kind alone changes nothing the user typed. A running import is never lost by closing
  // ("Close, keep importing"), so it needs no prompt.
  const baseline = useMemo(() => initialDraft(initial), [request]);
  const typed = !(
    draft.name === baseline.name &&
    draft.autoRefresh === baseline.autoRefresh &&
    sameDraft(draft.m3u, baseline.m3u) &&
    sameDraft(draft.xtream, baseline.xtream) &&
    sameDraft(draft.stalker, baseline.stalker)
  );
  const dirty = !submitting && (pasting ? box.dirty : typed);
  const guard = useDiscardGuard({ open, dirty, onClose: dismiss });

  // The source a refused add duplicates: the error offers to open or refresh it instead.
  const duplicateId = submitError ? duplicateSourceId(submitError) : null;
  const duplicateName = duplicateId && submitError ? (sources.data?.find((s) => s.id === duplicateId)?.name ?? duplicateSourceName(submitError)) : null;
  // What failed, as the source card says it (naming the host), in place of a summary and a hint
  // that repeated the field's error. Errors the app does not recognise keep the summary and hint.
  const submitInfo = submitError && !duplicateId ? classifySourceError(submitError.message, submitError.code) : null;
  const submitCause =
    submitInfo && submitInfo.kind !== 'unknown'
      ? t(submitInfo.kind === 'auth' ? `sourceErrorAuth_${draft.kind}` : SOURCE_ERROR_KEYS[submitInfo.kind], {
          host: submitInfo.host ?? draftHost(draft) ?? t('sourceErrorHostFallback'),
        })
      : null;
  // Leaving the page closes the dialog. Not through onClose: the host clears its `?add` params with a
  // navigation of its own, which would cancel this one. Replace, so Back does not reopen the dialog.
  const openDuplicate = (id: string) => {
    if (failed) discardFailed(failed);
    navigate(`/s/${id}/live`, { replace: true });
  };
  const refreshDuplicate = (id: string) => {
    // The source card shows the refresh, and the shell toasts how it ends.
    beginImport(id);
    void rpc('sources.refresh', { id }).then(
      () => Promise.all([invalidate('sources.'), invalidate('catalog.')]),
      () => invalidate('sources.'),
    );
    dismiss();
  };

  /**
   * The source this dialog's `sources.add` created when the response never arrived: the one id
   * not known at the first submit (or, when several are new, the one with this kind and name).
   */
  const adoptCreatedSource = async (args: SourcesAddArgs): Promise<string | null> => {
    const known = claimRef.current.knownAtSubmit;
    if (!known) return null;
    let list: Source[];
    try {
      list = await rpc('sources.list');
    } catch {
      return null;
    }
    const fresh = list.filter((s) => !known.has(s.id));
    if (fresh.length === 1) return fresh[0]!.id;
    const same = fresh.filter((s) => s.kind === args.kind && s.name === args.name);
    return same.length === 1 ? same[0]!.id : null;
  };

  /**
   * Retries the source a failed add left behind. Same kind and M3U origin: save the edited details
   * and re-import it. Otherwise (or when it is gone) the config cannot be patched, so it is replaced.
   */
  const retry = async (id: string, named: SourceDraft, args: SourcesAddArgs, live: () => boolean): Promise<Source | null> => {
    let existing: Source | null = null;
    try {
      existing = await rpc('sources.get', { id });
    } catch (e) {
      if (RpcError.from(e).code !== 'not_found') throw e;
    }
    const patchable =
      existing !== null &&
      existing.kind === args.kind &&
      (args.kind !== 'm3u' || (existing.m3u?.origin === args.m3u?.origin && args.m3u?.origin !== 'text'));
    if (existing && patchable) {
      const patch = buildUpdatePatch(existing, named, { isDesktop });
      if (!patch.ok) {
        if (live()) setErrors(patch.errors);
        return null;
      }
      if (Object.keys(patch.value).length > 0) await rpc('sources.update', { id, patch: patch.value });
      // Drop the previous attempt's error entry and cancel request so the progress view starts fresh.
      beginImport(id);
      return rpc('sources.refresh', { id });
    }
    if (existing) await rpc('sources.remove', { id });
    if (live()) setFailed(null);
    return rpc('sources.add', args);
  };

  // Locked while an import runs: switching kind mid-import would show a form that is not the one importing.
  // The current tab stays enabled so it keeps its place in the tab order.
  // On a phone the three full names do not fit in one row: the tabs show the short name, and the
  // full one stays the tab's accessible name. Xtream first, as on the empty Sources page.
  const kinds: { id: SourceKind; label: ReactNode; disabled: boolean }[] = (
    [
      ['xtream', t('kindXtream'), t('kindXtreamShort')],
      ['m3u', t('kindM3u'), t('kindM3uShort')],
      ['stalker', t('kindStalker'), t('kindStalkerShort')],
    ] as const
  ).map(([id, label, short]) => ({
    id,
    label: (
      <>
        <span aria-hidden className="sm:hidden">
          {short}
        </span>
        <span className="max-sm:sr-only">{label}</span>
      </>
    ),
    disabled: submitting && id !== draft.kind,
  }));

  // The name comes after the address: it is optional, and the app suggests one from the address.
  const nameField = (
    <Field label={t('sourceName')} optional optionalLabel={t('optional')} error={errors.name ? t(errors.name) : null}>
      {(p) => (
        <Input
          {...p}
          autoComplete="off"
          disabled={submitting}
          maxLength={120}
          // The name a submit uses when this is left empty, as a placeholder so it never lands in the middle of
          // what the user is typing. None before there is an address: an invented example name read
          // as the one the source would get.
          placeholder={defaultName(draft, t('originPasted'), takenNames) || undefined}
          value={draft.name}
          // A prefilled name (deep link) is replaced by the first keystroke until the user edits it.
          onFocus={(e) => {
            if (!nameTouched && draft.name) e.currentTarget.select();
          }}
          onChange={(e) => {
            setNameTouched(e.target.value.length > 0);
            setDraft((d) => ({ ...d, name: e.target.value }));
          }}
        />
      )}
    </Field>
  );

  // While the import runs the fields step aside; they come back as they were when it ends.
  const fields = !submitting && !pasting;
  const isTextOrigin = draft.kind === 'm3u' && draft.m3u.origin !== 'url' && !(draft.m3u.origin === 'file' && isDesktop);
  // The request headers are an advanced option: last in the form, after the name and auto refresh.
  const setHeaders = (headers: HeadersDraft) =>
    setDraft((d) =>
      d.kind === 'm3u' ? { ...d, m3u: { ...d.m3u, headers } } : d.kind === 'xtream' ? { ...d, xtream: { ...d.xtream, headers } } : { ...d, stalker: { ...d.stalker, headers } },
    );

  return (
    <>
      <Dialog
        open={open}
        onClose={guard.request}
        // A click on the backdrop never throws typed details away (SS-1); Escape and Cancel ask first.
        dismissible={!dirty}
        title={t('addSource')}
        // Opened from a tile, the user just chose the kind, and from the page's box the app did;
        // asking again above its tab only pushed the form down a line.
        description={pasting ? `${t('addBoxLead')} ${t('addBoxDrop')}` : initial?.kind || initial?.draft ? undefined : t('addSourceLead')}
        size="lg"
        // As tall as the window allows on a phone, whatever the kind: a sheet as tall as its form
        // moved the kind and origin choices under the finger at every switch.
        className="max-sm:h-[calc(100dvh-1.5rem)]"
        testId="add-source-dialog"
        footer={
          <>
            <Button variant="ghost" onClick={guard.request}>
              {submitting ? t('closeKeepImporting') : t('cancel')}
            </Button>
            <Button
              variant="primary"
              loading={submitting}
              disabled={pasting && !box.ready}
              onClick={() => (pasting ? addPasted() : void submit())}
              data-testid="add-source-submit"
            >
              {submitting ? t(failed ? 'retrying' : 'adding') : t(failed ? 'retryImport' : 'addSourceSubmit')}
            </Button>
          </>
        }
      >
        <form
          ref={bodyRef}
          noValidate
          className="flex flex-col gap-6"
          onSubmit={(e) => {
            e.preventDefault();
            if (pasting) addPasted();
            else void submit();
          }}
        >
          {pasting ? (
            <>
              <PasteField box={box} fieldRef={pasteRef} autoFocus />
              <div className="-mt-1 flex flex-wrap items-center gap-2">
                <ChooseFileButton box={box} />
                <Button icon={<PencilLine aria-hidden size={18} />} onClick={enterByHand} data-testid="add-source-by-hand">
                  {t('addByHand')}
                </Button>
              </div>
            </>
          ) : submitting && start ? null : (
            <div
              onPointerDown={() => {
                pointerPick.current = true;
              }}
              onKeyDown={() => {
                pointerPick.current = false;
              }}
            >
              <Tabs items={kinds} value={draft.kind} label={t('sourceType')} onChange={(id) => setKind(id as SourceKind)} />
            </div>
          )}

          {/* How the last try ended stands over the fields: under them it sat below the fold of most windows. */}
          {cancelled && !submitting ? (
            <div ref={cancelledRef} tabIndex={-1} role="status" className={cn(FORM_NOTE, 'bg-field')} data-testid="add-source-cancelled">
              <ImportProgressView
                entry={{ sourceId: '', phase: 'cancelled', done: 0, at: 0 }}
                cancelledNote={t(failed ? 'cancelledRetryNote' : 'cancelledAddNote')}
              />
            </div>
          ) : null}

          {submitError ? (
            <div ref={errorRef} tabIndex={-1} role="alert" className={cn(FORM_NOTE, 'flex gap-3 bg-danger/12')} data-testid="add-source-error">
              <CircleAlert aria-hidden size={18} className="mt-0.5 shrink-0 text-danger" />
              <div className="flex min-w-0 flex-col gap-1">
                {duplicateId ? (
                  // Nothing failed: the address is already a source. Name it, and offer it right here.
                  <p className="font-medium text-fg" dir="auto">
                    {duplicateName ? t('duplicateTitle', { name: duplicateName }) : t('errorSummaryConflict')}
                  </p>
                ) : (
                  <>
                    <p className="font-medium text-fg">{t('addFailed')}</p>
                    {submitCause ? (
                      // The source card's wording: one line that names the host and what to check.
                      <p className="text-fg" data-testid="add-source-error-message">
                        {submitCause}
                      </p>
                    ) : (
                      <>
                        <p className="text-fg">{t(summaryKey(submitError))}</p>
                        <p className="text-fg-muted">{t(nextStepKey(submitError, draft.kind))}</p>
                      </>
                    )}
                    {failed ? (
                      <p className="text-fg-muted" data-testid="add-source-retry-note">
                        {t('addRetryNote', { name: failed.name })}
                      </p>
                    ) : null}
                  </>
                )}
                {/* The way out comes before the technical details, so it stays in view on a short window. */}
                {duplicateId ? (
                  <div className="mt-1 flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" onClick={() => openDuplicate(duplicateId)} data-testid="add-source-open-existing">
                      {t('open')}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => refreshDuplicate(duplicateId)} data-testid="add-source-refresh-existing">
                      {t('refresh')}
                    </Button>
                  </div>
                ) : failed ? null : (
                  /* With a failed source on file the footer button already reads "Try again". */
                  <div className="mt-1 flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" onClick={() => void submit()} data-testid="add-source-retry">
                      {t('tryAgain')}
                    </Button>
                  </div>
                )}
                <TechnicalDetails className="mt-1">{redactText(submitError.message)}</TechnicalDetails>
              </div>
            </div>
          ) : null}

          {/* No disabled copy of the form during the import: it pushed the progress, the one thing
              to watch, under a phone's footer. Its heading names the source, its line the host. */}
          {fields && draft.kind === 'm3u' ? (
            <M3uForm
              mode="add"
              autoFocusAddress
              value={draft.m3u}
              onChange={(m3u) => setDraft((d) => ({ ...d, m3u }))}
              errors={errors}
              isDesktop={isDesktop}
              disabled={submitting}
              onFieldBlur={onFieldBlur}
              showHeaders={false}
              onUseXtream={(xtream) => {
                setDraft((d) => ({ ...d, kind: 'xtream', xtream: { ...d.xtream, ...xtream } }));
                setErrors({});
              }}
            />
          ) : null}
          {fields && draft.kind === 'xtream' ? (
            <XtreamForm
              value={draft.xtream}
              onChange={(xtream) => setDraft((d) => ({ ...d, xtream }))}
              errors={errors}
              onErrors={setErrors}
              disabled={submitting}
              autoFocusAddress
              onFieldBlur={onFieldBlur}
              showHeaders={false}
            />
          ) : null}
          {fields && draft.kind === 'stalker' ? (
            <StalkerForm
              value={draft.stalker}
              onChange={(stalker) => setDraft((d) => ({ ...d, stalker }))}
              errors={errors}
              onErrors={setErrors}
              disabled={submitting}
              autoFocusAddress
              onFieldBlur={onFieldBlur}
              showHeaders={false}
            />
          ) : null}

          {fields ? (
            <>
              {nameField}

              <Toggle
                checked={draft.autoRefresh && !isTextOrigin}
                disabled={isTextOrigin}
                onChange={(autoRefresh) => setDraft((d) => ({ ...d, autoRefresh }))}
                label={t('autoRefresh')}
                description={isTextOrigin ? t('autoRefreshUnavailable') : refreshHint}
              />

              <HeadersFields value={draft[draft.kind].headers} onChange={setHeaders} errors={errors} prefix={`${draft.kind}.headers`} />
            </>
          ) : null}

          {submitting ? (
            <div
              ref={progressRef}
              tabIndex={-1}
              data-autofocus=""
              className="flex scroll-my-4 flex-col gap-3 rounded-xl bg-field p-5 outline-none"
              data-testid="add-source-progress"
            >
              <p className="flex items-center gap-2.5 text-body font-semibold text-fg">
                <LoaderCircle aria-hidden size={18} className="shrink-0 motion-safe:animate-spin" />
                <span className="min-w-0 truncate" dir="auto">
                  {t('importingTitle', { name: draft.name.trim() || defaultName(draft, t('originPasted'), takenNames) || t(KIND_NAME[draft.kind]) })}
                </span>
              </p>
              <ImportProgressView
                entry={progress}
                kind={draft.kind}
                host={draftHost(draft)}
                startedAt={startedAt ?? undefined}
                onCancel={progress ? onCancelImport : undefined}
                cancelling={cancellingImport}
              />
            </div>
          ) : null}

          {/* Enter in any field submits. */}
          <button type="submit" hidden tabIndex={-1} aria-hidden />
        </form>
      </Dialog>
      {guard.prompt}
    </>
  );
}
