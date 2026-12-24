/**
 * Reads what a provider sent (a link, a login, the whole message, a playlist) and says which kind of
 * source it holds and what is still missing. Pure, and all on this device: nothing here asks a
 * server, and nothing keeps the text.
 */

import type { SourceKind } from '@/api/types';

import { emptyDraft, type SourceDraft } from './draft';
import { checkHttpUrl, looksLikeFullPortal, normalizeMac, normalizeXtreamServer } from './validate';

/** What a source may still need before it can be added. */
export type SourcePart = 'address' | 'username' | 'password' | 'mac';

export interface FoundSource extends Record<SourcePart, string> {
  kind: SourceKind;
  /** The link as it was written: what a playlist is loaded from. `address` is the server or portal in it. */
  link: string;
  /** Set when the text is the playlist itself: the channels it lists. */
  channels?: number;
}

/** A message is short; only a playlist is long, and that one is recognised by its first line. */
const MESSAGE_MAX = 20_000;

/** Four addresses or more, one per line and nothing else: a playlist without its usual header. */
function isLinkList(text: string): boolean {
  const lines = text.slice(0, MESSAGE_MAX).split(/[\r\n]+/).filter((line) => line.trim());
  return lines.length > 3 && lines.every((line) => /^\s*(?:#|https?:\/\/\S+\s*$)/i.test(line));
}

/** The text is a playlist, not a message with a link to one. */
export function isPlaylistText(text: string): boolean {
  return /^\s*#EXTM3U/i.test(text.slice(0, 200)) || /^#EXTINF\s*:/im.test(text) || isLinkList(text);
}

/** The entries of a playlist, without reading it line by line (some hold a hundred thousand). */
export function countEntries(text: string): number {
  let n = 0;
  for (let at = text.indexOf('#EXTINF'); at >= 0; at = text.indexOf('#EXTINF', at + 7)) n += 1;
  return n || (text.match(/^\s*https?:\/\//gim)?.length ?? 0);
}

// ---------------------------------------------------------------------------------------- links

/**
 * What a link is: `account` carries a login, `portal` is a set-top box's address, `playlist` says so
 * itself, `server` is a bare host. `other` is any other page, most likely a playlist behind a short link.
 */
type LinkRole = 'account' | 'portal' | 'playlist' | 'server' | 'other';

interface Link {
  /** As written, with a scheme. */
  raw: string;
  url: URL;
  role: LinkRole;
  /** It follows a word such as "Server:" or "Portal:". */
  labelled: boolean;
}

/** Where a provider can be asked something, or an app downloaded: never the source itself. */
const ELSEWHERE = /(?:^|\.)(?:t\.me|telegram\.(?:me|org)|wa\.me|whatsapp\.com|discord\.gg|youtube\.com|youtu\.be|facebook\.com|instagram\.com|play\.google\.com|apps\.apple\.com|paypal\.(?:com|me))$/i;
/** Guides, apps and pictures a message links to as well. */
const NOT_A_SOURCE = /\.(?:xml|xmltv|gz|apk|exe|dmg|zip|rar|pdf|png|jpe?g|gif|webp)$|\/xmltv\.php$/i;
const PORTAL_PATH = /\/(?:c|stalker_portal|magportal|ministra)(?:\/|$)|\/portal(?:\.php|\/)?$|\/server\/load\.php$/i;
const PLAYLIST_LINK = /\.(?:m3u8?|txt)$|m3u|playlist/i;
/** A panel's newer playlist link, with the login in its path. */
const LOGIN_PATH = /^\/playlist\/([^/]+)\/([^/]+)\/m3u/i;

function loginIn(url: URL): { username: string; password: string } | null {
  const username = url.searchParams.get('username');
  const password = url.searchParams.get('password');
  if (username && password) return { username, password };
  const path = LOGIN_PATH.exec(url.pathname);
  if (!path) return null;
  try {
    return { username: decodeURIComponent(path[1]!), password: decodeURIComponent(path[2]!) };
  } catch {
    return null;
  }
}

/** Reads one link; null for one that is no source (a chat, an app, a guide). */
function readLink(raw: string): Omit<Link, 'labelled'> | null {
  const check = checkHttpUrl(raw);
  if (!check.ok) return null;
  const url = new URL(check.url);
  const role = ((): LinkRole | null => {
    if (loginIn(url)) return 'account';
    if (ELSEWHERE.test(url.hostname) || NOT_A_SOURCE.test(url.pathname)) return null;
    if (PORTAL_PATH.test(url.pathname)) return 'portal';
    if (PLAYLIST_LINK.test(url.pathname + url.search)) return 'playlist';
    return url.pathname === '/' && !url.search ? 'server' : 'other';
  })();
  return role && { raw: check.url, url, role };
}

/** The server behind a link: what an account signs in to. A portal's or a playlist's path is not part of it. */
function serverOf(link: Omit<Link, 'labelled'>): string {
  if (link.role === 'portal' || link.role === 'playlist' || LOGIN_PATH.test(link.url.pathname)) return link.url.origin;
  const server = normalizeXtreamServer(link.raw);
  return server.ok ? server.url : link.url.origin;
}

// --------------------------------------------------------------------------------------- labels

/**
 * What the parts of a login are called in a message, in the languages the app speaks. The second list
 * holds the words that may stand right after another letter, in scripts that write no space there.
 */
const WORDS: Record<'username' | 'password' | 'address', [spaced: string, unspaced: string]> = {
  username: [
    "user ?names?|user ?id|user|login(?: ?(?:name|id))?|benutzer(?:name)?|nutzername|anmeldename|nom d['’]utilisateur|utilisateur|identifiant|" +
      'nombre de usuario|usuario|nome de (?:usu[áa]rio|utilizador)|usu[áa]rio|utilizador|nome utente|utente|gebruiker(?:snaam)?|' +
      'nazwa u[żz]ytkownika|u[żz]ytkownik|kullan[ıi]c[ıi](?: ad[ıi])?|felhaszn[áa]l[óo](?:i? ?n[ée]v)?|имя пользователя|пользователь|логин|' +
      'імя карыстальніка|карыстальнік|лагін|[όο]νομα χρ[ήη]στη|χρ[ήη]στης',
    'اسم المستخدم|المستخدم|يوزر|ユーザー ?(?:名|id)|ログイン ?id|사용자 ?(?:이름|명|id)|아이디|用户名|用戶名|使用者名稱|账号|帐号|帳號',
  ],
  password: [
    'pass ?words?|passwd|pass|pwd|passwort|kennwort|mot de passe|mdp|contrase[ñn]a|clave|senha|palavra[- ]passe|wachtwoord|has[łl]o|' +
      '[şs][iİı]fre|parola|jelsz[óo]|пароль|κωδικ[όο]ς(?: πρ[όο]σβασης)?|συνθηματικ[όο]',
    'كلمة (?:المرور|السر)|باسورد|パスワード|비밀번호|패스워드|密码|密碼',
  ],
  address: [
    '(?:server|host(?:name)?|portal|panel|dns|url|link|address)(?:[ _/-]*(?:url|address|name|link|host|server|dns|portal))*|adresse|serveur|h[ôo]te|lien|' +
      'servidor|direcci[óo]n|enlace|endere[çc]o|indirizzo|adres|serwer|sunucu|szerver|kiszolg[áa]l[óo]|c[íi]m|сервер|адрес|адрас|портал|партал|хост|ссылка|' +
      'διακομιστ[ήη]ς|διε[ύυ]θυνση',
    'الخادم|سيرفر|الرابط|البورتال|العنوان|サーバー?|ポータル|アドレス|서버|포털|주소|服务器|服務器|伺服器|地址|网址|網址',
  ],
};

type Field = keyof typeof WORDS;
const FIELDS: readonly Field[] = ['username', 'password', 'address'];

/** After a word: the bold or quote marks that close it, then what separates it from its value. */
const SEPARATOR = '(?: ?#?\\d{1,2})?[*_`"\'”»)\\]]*(?:\\s*[:：=➤➔➜→►▶»>|]+|\\s+[-–—](?=\\s))';

let patterns: { labelled: RegExp; alone: RegExp } | null = null;
/** Built on first use: the two are long, and only the box needs them. */
function labelPatterns() {
  patterns ??= (() => {
    const any = FIELDS.map((f) => `(?<${f}>(?<![\\p{L}\\p{N}])(?:${WORDS[f][0]})(?![\\p{L}])|${WORDS[f][1]})`).join('|');
    return {
      labelled: new RegExp(`(?:${any})${SEPARATOR}`, 'giu'),
      // "Username abc123" on a line of its own, with nothing between the two.
      alone: new RegExp(`^[^\\p{L}\\p{N}]*(?:${any})\\s+(?<value>\\S+)\\s*$`, 'iu'),
    };
  })();
  return patterns;
}

/** The first word of `text`, without the quotes or bold marks around it. */
function firstWord(text: string): string {
  const word = /^[\s*_`"'“”«([]*(\S+)/.exec(text)?.[1] ?? '';
  return word.replace(/["'“”»`*)\]]+$/, '').replace(/[,;]+$/, '');
}

const fieldOf = (groups: Record<string, string | undefined> | undefined): Field | undefined => FIELDS.find((f) => groups?.[f] !== undefined);

/** The login and address a message spells out, one word each; '' where it says nothing. */
function readLabels(lines: readonly string[]): Record<Field, string[]> {
  const { labelled, alone } = labelPatterns();
  const out: Record<Field, string[]> = { username: [], password: [], address: [] };
  for (const [i, line] of lines.entries()) {
    const hits = [...line.matchAll(labelled)];
    for (const [n, hit] of hits.entries()) {
      const field = fieldOf(hit.groups);
      if (!field) continue;
      const next = hits[n + 1];
      let value = firstWord(line.slice(hit.index + hit[0].length, next?.index));
      if (next) value = value.replace(/[/|]+$/, '');
      // "Password:" at the end of a line: its value is on the next, unless that starts another part.
      if (!value && !next) {
        const below = lines[i + 1] ?? '';
        if (below.search(labelled) < 0) value = firstWord(below);
      }
      if (value) out[field].push(value);
    }
    if (hits.length > 0) continue;
    const pair = alone.exec(line);
    const field = fieldOf(pair?.groups);
    if (field) out[field].push(firstWord(pair!.groups!.value!));
  }
  return out;
}

// -------------------------------------------------------------------------------------- the whole

const SCHEME_LINK = /https?:\/\/[^\s<>"'`|]+|(?<![\p{L}\p{N}./:@-])(?:[a-z0-9-]+\.)+[a-z0-9-]+(?::\d+)?\/(?:get|player_api)\.php\?[^\s<>"'`|]+/giu;
/** A host without a scheme, with a port or a path perhaps. */
const BARE_HOST = /^(?:(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}|\d{1,3}(?:\.\d{1,3}){3})(?::\d{1,5})?(?:\/\S*)?$/i;
const MAC = /(?<![0-9a-f:-])(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}(?![0-9a-f:-])/i;
const BARE_MAC = /\bmac\b.{0,24}?(?<![0-9a-z])([0-9a-f]{12})(?![0-9a-z])/i;

/** Stands for a link while the labels are read, so a `username=` inside one is not taken for a label. */
const MARK = '\uE000';
const LINK_MARK = /^\uE000(\d+)\uE000$/;

const found = (kind: SourceKind, parts: Partial<FoundSource>): FoundSource => ({ kind, link: '', address: '', username: '', password: '', mac: '', ...parts });

/** What `raw` holds, or null when there is no link, login or playlist in it. */
export function recognize(raw: string): FoundSource | null {
  if (isPlaylistText(raw)) return found('m3u', { channels: countEntries(raw) });
  const text = raw
    .slice(0, MESSAGE_MAX)
    // Direction marks and joiners a chat puts between words, and a link copied out of a page's source.
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '')
    .replace(/&amp;/gi, '&')
    .trim();
  if (!text) return null;

  const links: Link[] = [];
  const marked = text.replace(SCHEME_LINK, (match) => {
    // The bracket or full stop after a link in a sentence is not part of it.
    const link = readLink(match.replace(/[),.;:>\]}*]+$/, ''));
    if (!link) return ' ';
    links.push({ ...link, labelled: false });
    return `${MARK}${links.length - 1}${MARK}`;
  });
  const lines = marked.split(/[\r\n]+/).filter((line) => line.trim());
  const labels = readLabels(lines);

  const account = links.find((l) => l.role === 'account');
  if (account) return found('xtream', { link: account.raw, address: serverOf(account), ...loginIn(account.url)! });

  for (const value of labels.address) {
    const at = LINK_MARK.exec(value)?.[1];
    if (at !== undefined) links[Number(at)]!.labelled = true;
    else if (BARE_HOST.test(value)) {
      const link = readLink(value);
      if (link) links.push({ ...link, labelled: true });
    }
  }
  // A host typed or copied without its scheme: alone, or over the two lines of its login.
  const words = lines.map((line) => line.trim());
  if (links.length === 0 && (words.length === 1 || words.length === 3) && BARE_HOST.test(words[0]!)) {
    const link = readLink(words[0]!);
    if (link) links.push({ ...link, labelled: false });
    words[0] = `${MARK}0${MARK}`;
  }

  const value = (field: 'username' | 'password') => labels[field].find((v) => !v.includes(MARK)) ?? '';
  let username = value('username');
  let password = value('password');
  // An address with two lines under it and no word for either: the login, as many providers send it.
  if (!username && !password && words.length === 3 && LINK_MARK.test(words[0]!) && words.slice(1).every((w) => /^[^\s:=\uE000]+$/.test(w))) {
    username = words[1]!;
    password = words[2]!;
  }

  const macText = MAC.exec(text.replace(/%3a/gi, ':'))?.[0] ?? BARE_MAC.exec(text)?.[1];
  const mac = normalizeMac(macText) ?? '';
  // The most likely server: named as one, then with a port of its own (a provider's website has none).
  const rank = (l: Link) => (l.labelled ? 4 : 0) + (l.url.port ? 2 : 0) + (l.role === 'server' ? 1 : 0);
  const best = links.reduce<Link | undefined>((a, b) => (a && rank(a) >= rank(b) ? a : b), undefined);
  const portal = links.find((l) => l.role === 'portal');

  // A box's address wins, unless the message has a whole login for a server too: that one brings more.
  const login = username !== '' && password !== '' && best !== undefined && best.role !== 'portal';
  if (mac && !login) {
    const at = portal ?? best;
    return found('stalker', { link: at?.raw ?? '', address: at?.raw ?? '', mac, username, password });
  }
  if (username || password) return found('xtream', { link: best?.raw ?? '', address: best ? serverOf(best) : '', username, password });
  if (portal) return found('stalker', { link: portal.raw, address: portal.raw });
  const playlist = links.find((l) => l.role === 'playlist');
  if (playlist) return found('m3u', { link: playlist.raw, address: playlist.raw });
  if (!best) return null;
  return best.role === 'server' ? found('xtream', { link: best.raw, address: serverOf(best) }) : found('m3u', { link: best.raw, address: best.raw });
}

/** What has to be filled in before `source` can be added, in the order a form asks for it. */
export function missingParts(source: FoundSource): SourcePart[] {
  if (source.kind === 'm3u') return [];
  const needed: SourcePart[] = source.kind === 'xtream' ? ['address', 'username', 'password'] : ['address', 'mac'];
  return needed.filter((part) => !source[part].trim());
}

/**
 * The add form filled in with what was found; `text` is the playlist when that is what was pasted.
 * Each kind gets the parts it has a field for, so a wrong guess is put right by picking another kind.
 */
export function draftOf(source: FoundSource, text = ''): SourceDraft {
  const d = emptyDraft(source.kind);
  if (source.channels !== undefined) return { ...d, m3u: { ...d.m3u, origin: 'text', text } };
  const { username, password } = source;
  const server = readLink(source.address);
  d.m3u = { ...d.m3u, url: source.link || source.address };
  d.xtream = { ...d.xtream, serverUrl: source.kind === 'xtream' || !server ? source.address : serverOf(server), username, password };
  d.stalker = {
    ...d.stalker,
    portalUrl: source.address,
    macAddress: source.mac,
    isFullPortal: looksLikeFullPortal(source.address),
    ...(source.kind === 'stalker' ? { username, password } : {}),
  };
  return d;
}
