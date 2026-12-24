import { CircleCheck, FileText, Info, X } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';

import { useRpcQuery } from '@/api/query';
import { isDesktop } from '@/api/transport';
import { useStable } from '@/features/live/guide/useStable';
import { Button, IconButton, Input, Textarea, cn, isTypingTarget } from '@/ui';

import { defaultName } from '../lib/draft';
import { accountAt, maskMac } from '../lib/origin';
import type { FoundSource, SourcePart } from '../lib/recognize';
import type { PasteBox } from '../lib/usePasteBox';
import { displayHost, formatMacInput, hasEdgeSpace } from '../lib/validate';
import { Field } from './Field';
import { SecretInput } from './SecretInput';

/** The kinds of file a playlist comes in, for the browser's picker. */
const ACCEPT = '.m3u,.m3u8,.txt,audio/x-mpegurl,application/vnd.apple.mpegurl,application/x-mpegurl,text/plain';

/** Whether a dialog other than the one the field is in would take what is pasted or dropped on the page. */
function coveredByDialog(field: HTMLElement | null): boolean {
  const layers = document.querySelectorAll('[data-dialog-layer]:not([data-state="closed"])');
  const top = layers[layers.length - 1];
  return top !== undefined && !top.contains(field);
}

/**
 * Lets the whole page take what is meant for the box: Ctrl+V with the focus anywhere but in another
 * field, and a file dropped anywhere. Without it a file that misses the box replaces the app with itself.
 */
function usePageIntake(box: PasteBox, field: RefObject<HTMLElement | null>, focus: () => void): boolean {
  const [over, setOver] = useState(false);
  const takeFile = useStable((file: File) => void box.takeFile(file));
  const takeText = useStable((text: string) => {
    box.setText(text);
    focus();
  });
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented || !e.clipboardData || coveredByDialog(field.current)) return;
      const text = e.clipboardData.getData('text/plain').trim();
      const file = e.clipboardData.files[0];
      // Text pasted into a field goes there; a file no field can take is meant for the box.
      if (text ? isTypingTarget(e.target) : !file) return;
      e.preventDefault();
      if (text) takeText(text);
      else if (file) takeFile(file);
    };
    const hasFile = (e: DragEvent) => e.dataTransfer?.types.includes('Files') === true;
    const onOver = (e: DragEvent) => {
      if (!hasFile(e)) return;
      e.preventDefault();
      setOver(!coveredByDialog(field.current));
    };
    const onLeave = (e: DragEvent) => {
      // Null only when the pointer leaves the window; between two elements it names the next one.
      if (e.relatedTarget === null) setOver(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFile(e)) return;
      e.preventDefault();
      setOver(false);
      const file = e.dataTransfer?.files[0];
      if (file && !coveredByDialog(field.current)) takeFile(file);
    };
    document.addEventListener('paste', onPaste);
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      document.removeEventListener('paste', onPaste);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [field, takeFile, takeText]);
  return over;
}

/** "Xtream Codes account, amber77 at line.example.com": what it is, and whose or where. Never the password, nor a whole MAC. */
function FoundLine({ source }: { source: FoundSource }) {
  const { t } = useTranslation('sources');
  const host = displayHost(source.address || undefined);
  const user = source.kind === 'stalker' ? (source.mac ? maskMac(source.mac) : '') : source.username;
  const where = host && user ? accountAt(user, host, t) : <bdi>{host ?? user}</bdi>;
  return (
    <p className="break-words text-fg-muted">
      <span className="font-semibold text-fg">{t(`kindLabel_${source.kind}`)}</span>
      {host || user ? (
        <>
          {/* A comma is read as a pause; the eye gets the dot the app puts between two facts. */}
          <span aria-hidden className="px-1.5 text-fg-subtle">
            ·
          </span>
          <span className="sr-only">, </span>
          {where}
        </>
      ) : null}
    </p>
  );
}

const PART_LABEL: Record<Exclude<SourcePart, 'address'>, string> = { username: 'username', password: 'password', mac: 'macAddress' };

/** One part the text did not have, asked for as the form asks for it. */
function PartField({ box, part }: { box: PasteBox; part: SourcePart }) {
  const { t } = useTranslation('sources');
  const [left, setLeft] = useState(false);
  const portal = box.source?.kind === 'stalker';
  const error = left ? box.errorOf(part) : null;
  const value = box.more[part];
  const label = part === 'address' ? t(portal ? 'portalUrl' : 'serverUrl') : t(PART_LABEL[part]);
  return (
    <Field label={label} error={error ? t(error) : null} hint={part === 'password' && hasEdgeSpace(value) ? t('passwordSpaceHint') : undefined}>
      {(p) =>
        part === 'password' ? (
          <SecretInput {...p} value={value} onChange={(e) => box.setMore(part, e.target.value)} />
        ) : (
          <Input
            {...p}
            autoComplete="off"
            spellCheck={false}
            autoCapitalize={part === 'mac' ? 'characters' : 'none'}
            inputMode={part === 'address' ? 'url' : undefined}
            className={part === 'mac' ? 'font-mono tracking-wide' : undefined}
            placeholder={part === 'mac' ? '00:1A:79:00:00:00' : part === 'address' ? (portal ? 'http://portal.example/c/' : 'http://provider.example:8080') : undefined}
            value={value}
            onChange={(e) => {
              setLeft(false);
              box.setMore(part, part === 'mac' ? formatMacInput(e.target.value) : e.target.value);
            }}
            onBlur={() => setLeft(true)}
          />
        )
      }
    </Field>
  );
}

/**
 * The box's field: whatever the provider sent goes in, and a line under it says what was recognised,
 * asks for the parts that are missing and offers a name. A playlist stands in the field's place as
 * one line, with its name and how many channels it lists. Enter adds the source once it is complete;
 * until then, and with Shift, it is a line break.
 */
export function PasteField({ box, fieldRef, autoFocus = false }: { box: PasteBox; fieldRef: RefObject<HTMLTextAreaElement | null>; autoFocus?: boolean }) {
  const { t } = useTranslation('sources');
  const rootRef = useRef<HTMLDivElement>(null);
  const over = usePageIntake(box, rootRef, () => fieldRef.current?.focus());
  const sources = useRpcQuery('sources.list', undefined);
  const taken = (sources.data ?? []).map((s) => s.name);
  const { held, source, asked } = box;
  const complete = asked.length === 0;
  return (
    <div ref={rootRef} className="flex flex-col" data-testid="paste-field">
      {held ? (
        <div
          className={cn('flex min-h-32 items-center gap-4 rounded-2xl bg-field px-5 py-4', over && 'inset-ring-3 inset-ring-focus')}
          role="group"
          aria-label={t('playlistFile')}
          data-testid="paste-held"
        >
          <FileText aria-hidden size={28} className="shrink-0 text-fg-muted" />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5" role="status">
            <p dir="auto" className="truncate text-match-parent text-body font-semibold text-fg" title={held.path || held.name || undefined}>
              {held.name || t('originPasted')}
            </p>
            <p className="text-body-sm text-fg-muted">
              {held.channels === undefined ? t('fileHintDesktop') : t('shell:countChannels', { count: held.channels })}
            </p>
          </div>
          <IconButton
            label={t('removeMenu')}
            icon={<X aria-hidden size={20} />}
            onClick={() => {
              box.release();
              // The field comes back in this row's place.
              requestAnimationFrame(() => fieldRef.current?.focus());
            }}
            data-testid="paste-release"
          />
        </div>
      ) : (
        <Textarea
          ref={fieldRef}
          rows={3}
          aria-label={t('addBoxLabel')}
          placeholder={t('addBoxPlaceholder')}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          translate="no"
          value={box.text}
          onValueChange={box.setText}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || !box.ready) return;
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }}
          data-autofocus={autoFocus ? '' : undefined}
          className={cn('resize-none rounded-2xl px-5 py-4 text-title-sm font-normal', over && 'border-transparent inset-ring-3 inset-ring-focus')}
          data-testid="paste-text"
        />
      )}

      {/* Always there, so a screen reader hears what comes and goes in it. */}
      <div role="status" data-testid="paste-found">
        {source ? (
          <div className="mt-4 flex items-start gap-2.5">
            {complete ? <CircleCheck aria-hidden size={22} className="mt-px shrink-0 text-success" /> : <Info aria-hidden size={22} className="mt-px shrink-0 text-fg" />}
            <div className="flex min-w-0 flex-col gap-0.5">
              <FoundLine source={source} />
              {complete ? null : <p className="text-body-sm text-fg-muted">{t('addBoxMissing')}</p>}
            </div>
          </div>
        ) : box.lost ? (
          <p className="mt-4 max-w-[46rem] text-body-sm text-pretty text-fg-muted">{t('addBoxNothing')}</p>
        ) : null}
      </div>
      {box.fileError ? (
        <p role="alert" className="mt-4 text-body-sm text-danger">
          {box.fileError}
        </p>
      ) : null}

      {source || held ? (
        <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(14rem,100%),20rem))] gap-x-4 gap-y-4">
          {held ? null : asked.map((part) => <PartField key={part} box={box} part={part} />)}
          <Field label={t('sourceName')} optional optionalLabel={t('optional')}>
            {(p) => (
              <Input
                {...p}
                autoComplete="off"
                maxLength={120}
                value={box.name}
                placeholder={(box.draft && defaultName(box.draft, t('originPasted'), taken)) || undefined}
                onValueChange={box.setName}
              />
            )}
          </Field>
        </div>
      ) : null}
    </div>
  );
}

/** Choose a file: the system's picker on the desktop, the browser's elsewhere. */
export function ChooseFileButton({ box }: { box: PasteBox }) {
  const { t } = useTranslation('sources');
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      {isDesktop ? null : (
        <input
          ref={input}
          type="file"
          accept={ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          data-testid="paste-file-input"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void box.takeFile(file);
            e.target.value = '';
          }}
        />
      )}
      <Button
        icon={<FileText aria-hidden size={18} />}
        loading={box.reading}
        onClick={() => (isDesktop ? void box.pickFile() : input.current?.click())}
        data-testid="paste-choose-file"
      >
        {t('chooseFile')}
      </Button>
    </>
  );
}
