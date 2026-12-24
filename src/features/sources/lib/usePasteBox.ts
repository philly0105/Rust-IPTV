import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { isDesktop } from '@/api/transport';

import { blurError, buildAddArgs, emptyDraft, type SourceDraft } from './draft';
import { MAX_WEB_FILE_BYTES, PLAYLIST_EXTENSIONS, baseName, formatFileSize, pickPathDesktop, readFileText } from './files';
import { countEntries, draftOf, isPlaylistText, missingParts, recognize, type FoundSource, type SourcePart } from './recognize';

/** A playlist held in place of text: a chosen or dropped file, or one that was pasted whole. */
export interface HeldPlaylist {
  /** The file's name; '' for pasted text. */
  name: string;
  /** Desktop, chosen with the picker: where the file is, so each refresh reads it again. */
  path: string;
  text: string;
  /** Its entries; undefined for a path, which only the core reads. */
  channels?: number;
}

const NOTHING_MORE: Record<SourcePart, string> = { address: '', username: '', password: '', mac: '' };

/** `text` once the typing rests, and at once when it came in one piece (a paste) or went away. */
function useSettled(text: string, ms = 400): string {
  const [seen, setSeen] = useState(text);
  const [settled, setSettled] = useState(text);
  if (text !== seen) {
    setSeen(text);
    if (!text || Math.abs(text.length - seen.length) > 2) setSettled(text);
  }
  useEffect(() => {
    if (text === settled) return;
    const id = setTimeout(() => setSettled(text), ms);
    return () => clearTimeout(id);
  }, [text, settled, ms]);
  return settled;
}

/** What the text holds, with the parts typed by hand where it has none. */
function complete(source: FoundSource | null, more: Record<SourcePart, string>): FoundSource | null {
  if (!source) return null;
  const typed = Object.fromEntries(missingParts(source).map((part) => [part, part === 'password' ? more[part] : more[part].trim()]));
  return { ...source, ...typed, ...(typed['address'] ? { link: typed['address'] } : {}) };
}

/** The add form's name for a part, to check it as the form does. */
const PATH_OF: Record<'xtream' | 'stalker', Partial<Record<SourcePart, string>>> = {
  xtream: { address: 'xtream.serverUrl' },
  stalker: { address: 'stalker.portalUrl', mac: 'stalker.macAddress' },
};

export type PasteBox = ReturnType<typeof usePasteBox>;

/**
 * The one box for whatever a provider sent: its text or file, what was recognised in it, and the
 * few parts asked for because they were not in it. It lives in the component's memory only, never
 * in the address bar, the storage or a log, and is gone when the source is added or the page left.
 */
export function usePasteBox() {
  const { t, i18n } = useTranslation('sources');
  const [text, setText] = useState('');
  const [held, setHeld] = useState<HeldPlaylist | null>(null);
  const [more, setMore] = useState(NOTHING_MORE);
  const [name, setName] = useState('');
  const [reading, setReading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  const settled = useSettled(text);
  const source = useMemo(() => recognize(settled), [settled]);
  const asked = useMemo(() => (source ? missingParts(source) : []), [source]);

  /** The add form filled in; null while there is nothing to fill it with. */
  const draftFrom = (from: FoundSource | null): SourceDraft | null => {
    if (held) {
      const d = emptyDraft('m3u');
      const m3u = held.name ? { origin: 'file' as const, fileName: held.name, filePath: held.path, fileText: held.text } : { origin: 'text' as const, text: held.text };
      return { ...d, name, m3u: { ...d.m3u, ...m3u } };
    }
    const whole = complete(from, more);
    return whole && { ...draftOf(whole), name };
  };
  const draft = draftFrom(source);
  // As the form checks it, name aside: that one is optional.
  const ready = draft !== null && buildAddArgs({ ...draft, name: 'x' }, { isDesktop }).ok;

  const put = (next: string) => {
    setFileError(null);
    // A playlist is no text to read or edit: hold it, rather than lay a hundred thousand lines in a field.
    if (isPlaylistText(next)) {
      setHeld({ name: '', path: '', text: next, channels: countEntries(next) });
      setText('');
    } else setText(next);
  };

  const takeFile = async (file: File) => {
    setFileError(null);
    // Reading a huge file into one string can stall or crash the page; such lists belong at a URL.
    if (file.size > MAX_WEB_FILE_BYTES) return setFileError(t('errorFileTooLarge', { size: formatFileSize(file.size, i18n.language) }));
    setReading(true);
    try {
      const content = await readFileText(file);
      if (isPlaylistText(content)) {
        setHeld({ name: file.name, path: '', text: content, channels: countEntries(content) });
        setText('');
      } else if (recognize(content)) {
        // The provider's message, saved as a text file.
        setHeld(null);
        setText(content);
      } else setFileError(t('errorNotM3u'));
    } catch (e) {
      setFileError(t('errorFileRead', { message: e instanceof Error ? e.message : String(e) }));
    } finally {
      setReading(false);
    }
  };

  return {
    text,
    setText: put,
    held,
    /** Puts the text field back in the playlist's place. */
    release: () => {
      setHeld(null);
      setFileError(null);
    },
    /** What was recognised, with nothing typed by hand in it. */
    source,
    /** The parts the text does not have; they stay asked for while they are typed. */
    asked,
    more,
    setMore: (part: SourcePart, value: string) => setMore((m) => ({ ...m, [part]: value })),
    /** What is wrong with a part typed by hand, once its field is left; null while it is empty or right. */
    errorOf: (part: SourcePart): string | null => {
      const path = draft && draft.kind !== 'm3u' ? PATH_OF[draft.kind][part] : undefined;
      return draft && path ? blurError(draft, path) : null;
    },
    name,
    setName,
    draft,
    ready,
    /** The text says nothing the app can use. */
    lost: !held && settled.trim() !== '' && source === null,
    /** Something would be lost by leaving. */
    dirty: held !== null || text.trim() !== '' || Object.values(more).some(Boolean) || name.trim() !== '',
    reading,
    fileError,
    takeFile,
    /** Desktop: the system's picker. Its path is read by the core, however large the file. */
    pickFile: async () => {
      setFileError(null);
      try {
        const path = await pickPathDesktop({ title: t('chooseFile'), filterName: t('playlistFiles'), extensions: PLAYLIST_EXTENSIONS });
        if (path) setHeld({ name: baseName(path), path, text: '' });
      } catch (e) {
        setFileError(e instanceof Error ? e.message : String(e));
      }
    },
    /** The form for what is in the box this moment, also when Enter came before the typing rested. */
    take: () => draftFrom(recognize(text)),
    clear: () => {
      setText('');
      setHeld(null);
      setMore(NOTHING_MORE);
      setName('');
      setFileError(null);
    },
  };
}
