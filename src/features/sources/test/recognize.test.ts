/** What the box on the Sources page makes of whatever a provider sent. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { buildAddArgs } from '../lib/draft';
import { countEntries, draftOf, isPlaylistText, missingParts, recognize, type FoundSource } from '../lib/recognize';

/** The parts that hold something. */
function parts(text: string) {
  const f = recognize(text);
  if (!f) return null;
  const { kind, address, username, password, mac } = f;
  return Object.fromEntries(Object.entries({ kind, address, username, password, mac }).filter(([, v]) => v !== ''));
}
const account = { kind: 'xtream', address: 'http://line.northwind.example:8080', username: 'amber77', password: 'k3TTle' };

describe('recognize: links', () => {
  it('a playlist link, an account link and a portal, each by itself', () => {
    expect(parts('https://lists.example.com/tv/family.m3u')).toEqual({ kind: 'm3u', address: 'https://lists.example.com/tv/family.m3u' });
    expect(parts('  https://lists.example.com/tv/family.m3u8?key=abc\n')).toEqual({ kind: 'm3u', address: 'https://lists.example.com/tv/family.m3u8?key=abc' });
    expect(parts('http://line.northwind.example:8080/get.php?username=amber77&password=k3TTle&type=m3u_plus&output=ts')).toEqual(account);
    expect(parts('http://line.northwind.example:8080/player_api.php?username=amber77&password=k3TTle')).toEqual(account);
    expect(parts('http://line.northwind.example:8080/playlist/amber77/k3TTle/m3u_plus?output=ts')).toEqual(account);
    expect(parts('http://portal.example.com:8000/c/')).toEqual({ kind: 'stalker', address: 'http://portal.example.com:8000/c/' });
    expect(parts('http://portal.example.com/stalker_portal/server/load.php')?.kind).toBe('stalker');
  });

  it('a bare server is an account that still needs its login; any other page is taken for a playlist', () => {
    const server = recognize('http://line.northwind.example:8080')!;
    expect(server.kind).toBe('xtream');
    expect(missingParts(server)).toEqual(['username', 'password']);
    expect(parts('https://short.example/x7Yq')).toEqual({ kind: 'm3u', address: 'https://short.example/x7Yq' });
  });

  it('an address without its scheme, alone in the box', () => {
    expect(parts('line.northwind.example:8080')).toEqual({ kind: 'xtream', address: 'http://line.northwind.example:8080' });
    expect(parts('203.0.113.7:25461')).toEqual({ kind: 'xtream', address: 'http://203.0.113.7:25461' });
    expect(parts('portal.example.com/c/')).toEqual({ kind: 'stalker', address: 'http://portal.example.com/c/' });
    expect(parts('line.northwind.example:8080/get.php?username=amber77&password=k3TTle')).toEqual(account);
  });

  it('a link copied out of a sentence, a chat or a page’s source', () => {
    expect(parts('Your list is ready (https://lists.example.com/family.m3u).')?.address).toBe('https://lists.example.com/family.m3u');
    expect(parts('[Playlist](https://lists.example.com/family.m3u)')?.address).toBe('https://lists.example.com/family.m3u');
    expect(parts('http://line.northwind.example:8080/get.php?username=amber77&amp;password=k3TTle&amp;type=m3u')).toEqual(account);
    expect(parts('\u200Ehttp://line.northwind.example:8080/get.php?username=amber77&password=k3TTle\u200F')).toEqual(account);
  });

  it('keeps an escaped character of a login, and a server that lives under a path', () => {
    expect(parts('http://x.example.com/panel/get.php?username=a%40b.example&password=p%2Bq%26r')).toEqual({
      kind: 'xtream',
      address: 'http://x.example.com/panel',
      username: 'a@b.example',
      password: 'p+q&r',
    });
  });
});

describe('recognize: messages', () => {
  it('server, user and password on lines of their own', () => {
    expect(parts('Server: http://line.northwind.example:8080\nUsername: amber77\nPassword: k3TTle')).toEqual(account);
    expect(parts('Server: line.northwind.example:8080\nUser: amber77\nPass: k3TTle')).toEqual(account);
  });

  it('a whole welcome message: the account in it, not the website, the chat or the guide', () => {
    const message = `Welcome to Northwind Premium!

Manage your order at https://northwind.example/account
Questions? https://t.me/northwind_help

🔹 *URL:* http://line.northwind.example:8080
🔹 *Username:* amber77
🔹 *Password:* k3TTle

EPG: http://line.northwind.example:8080/xmltv.php
App: https://northwind.example/app.apk
Your plan ends on 2027-03-01. 3 connections.`;
    expect(parts(message)).toEqual(account);
  });

  it('several ways in at once: the whole account link', () => {
    const message = `M3U: http://line.northwind.example:8080/get.php?username=amber77&password=k3TTle&type=m3u_plus&output=ts
EPG: http://line.northwind.example:8080/xmltv.php?username=amber77&password=k3TTle
MAG portal: http://line.northwind.example:8080/c/ (MAC 00:1A:79:0A:0B:0C)`;
    expect(parts(message)).toEqual(account);
  });

  it.each([
    ['one line', 'Host: http://line.northwind.example:8080 User: amber77 Pass: k3TTle'],
    ['commas and slashes', 'URL: http://line.northwind.example:8080, username: amber77, password: k3TTle'],
    ['slashes', 'http://line.northwind.example:8080 / User: amber77/ Pass: k3TTle'],
    ['the values on the lines under their names', 'Server URL:\nhttp://line.northwind.example:8080\nUsername:\namber77\nPassword:\nk3TTle'],
    ['quotes', 'Server = "http://line.northwind.example:8080"\nUsername = "amber77"\nPassword = "k3TTle"'],
    ['arrows', 'Portal ➤ http://line.northwind.example:8080\nUsername ➤ amber77\nPassword ➤ k3TTle'],
    ['dashes', 'Server - http://line.northwind.example:8080\nUsername - amber77\nPassword - k3TTle'],
    ['no sign at all', 'http://line.northwind.example:8080\nusername amber77\npassword k3TTle'],
    ['three bare lines', 'http://line.northwind.example:8080\namber77\nk3TTle'],
    ['three bare lines, no scheme', 'line.northwind.example:8080\namber77\nk3TTle'],
    ['Windows line ends', 'Server: http://line.northwind.example:8080\r\n\r\nUsername: amber77\r\nPassword: k3TTle\r\n'],
    ['numbered servers', 'Server 1: http://line.northwind.example:8080\nServer 2: http://backup.northwind.example:8080\nUsername: amber77\nPassword: k3TTle'],
  ])('the same login, written with %s', (_how, message) => {
    expect(parts(message)).toEqual(account);
  });

  it.each([
    ['de', 'Adresse: http://line.northwind.example:8080\nBenutzername: amber77\nPasswort: k3TTle'],
    ['fr', 'Serveur : http://line.northwind.example:8080\nNom d’utilisateur : amber77\nMot de passe : k3TTle'],
    ['es', 'Servidor: http://line.northwind.example:8080\nUsuario: amber77\nContraseña: k3TTle'],
    ['pt', 'Servidor: http://line.northwind.example:8080\nUsuário: amber77\nSenha: k3TTle'],
    ['it', 'Indirizzo: http://line.northwind.example:8080\nNome utente: amber77\nPassword: k3TTle'],
    ['nl', 'Server: http://line.northwind.example:8080\nGebruikersnaam: amber77\nWachtwoord: k3TTle'],
    ['pl', 'Serwer: http://line.northwind.example:8080\nNazwa użytkownika: amber77\nHasło: k3TTle'],
    ['tr', 'Sunucu: http://line.northwind.example:8080\nKULLANICI ADI: amber77\nŞİFRE: k3TTle'],
    ['hu', 'Szerver: http://line.northwind.example:8080\nFelhasználónév: amber77\nJelszó: k3TTle'],
    ['ru', 'Сервер: http://line.northwind.example:8080\nЛогин: amber77\nПароль: k3TTle'],
    ['by', 'Сервер: http://line.northwind.example:8080\nІмя карыстальніка: amber77\nПароль: k3TTle'],
    ['el', 'Διεύθυνση: http://line.northwind.example:8080\nΌνομα χρήστη: amber77\nΚωδικός πρόσβασης: k3TTle'],
    ['ar', 'الرابط: http://line.northwind.example:8080\nاسم المستخدم: amber77\nكلمة المرور: k3TTle'],
    ['ja', 'サーバー：http://line.northwind.example:8080\nユーザー名：amber77\nパスワード：k3TTle'],
    ['ko', '서버: http://line.northwind.example:8080\n아이디: amber77\n비밀번호: k3TTle'],
    ['zh', '您的服务器：http://line.northwind.example:8080\n用户名：amber77\n密码：k3TTle'],
    ['zhtw', '伺服器：http://line.northwind.example:8080\n使用者名稱：amber77\n密碼：k3TTle'],
  ])('a login written in the language of its provider (%s)', (_lang, message) => {
    expect(parts(message)).toEqual(account);
  });

  it('a portal with its MAC address, in any of the ways one is written', () => {
    const portal = { kind: 'stalker', address: 'http://portal.example.com/c/', mac: '00:1A:79:0A:0B:0C' };
    expect(parts('Portal: http://portal.example.com/c/\nMAC: 00:1a:79:0a:0b:0c')).toEqual(portal);
    expect(parts('http://portal.example.com/c/ 00-1A-79-0A-0B-0C')).toEqual(portal);
    expect(parts('portal http://portal.example.com/c/ mac address: 001A790A0B0C')).toEqual(portal);
    // A bare server beside a MAC is a portal too.
    expect(parts('http://portal.example.com:8000\n00:1A:79:0A:0B:0C')).toEqual({ ...portal, address: 'http://portal.example.com:8000' });
    // Some portals ask for a login as well.
    expect(parts('Portal: http://portal.example.com/c/\nMAC: 00:1A:79:0A:0B:0C\nLogin: amber77\nPassword: k3TTle')).toEqual({ ...portal, username: 'amber77', password: 'k3TTle' });
  });

  it('says what is missing, in the order a form asks for it', () => {
    const missing = (text: string) => missingParts(recognize(text)!);
    expect(missing('Username: amber77\nPassword: k3TTle')).toEqual(['address']);
    expect(missing('Server: http://line.northwind.example:8080\nUsername: amber77')).toEqual(['password']);
    // "Password:" with nothing after it, and another part on the next line.
    expect(missing('Server: http://line.northwind.example:8080\nPassword:\nUsername: amber77')).toEqual(['password']);
    expect(missing('http://portal.example.com/c/')).toEqual(['mac']);
    expect(missing('00:1A:79:0A:0B:0C')).toEqual(['address']);
    expect(missing('https://lists.example.com/family.m3u')).toEqual([]);
  });

  it('finds nothing where there is nothing', () => {
    for (const text of ['', '   \n ', 'hello', 'I will send you the login tomorrow', 'https://t.me/northwind_help', 'support@northwind.example', 'User-Agent: VLC/3.0', 'http://line.example.com/guide.xml.gz']) {
      expect(recognize(text), text).toBeNull();
    }
  });
});

describe('recognize: the playlist itself', () => {
  const playlist = '#EXTM3U\n#EXTINF:-1 tvg-id="a",Harbor News\nhttp://line.northwind.example:8080/live/amber77/k3TTle/1.ts\n#EXTINF:-1,City TV\nhttp://a.example.com/2.ts\n';

  it('is a playlist, however many links and words it holds', () => {
    expect(isPlaylistText(playlist)).toBe(true);
    expect(isPlaylistText(`\uFEFF\n${playlist}`)).toBe(true);
    expect(isPlaylistText('Here is your link: http://a.example.com/list.m3u')).toBe(false);
    expect(recognize(playlist)).toMatchObject({ kind: 'm3u', channels: 2, address: '' });
    expect(countEntries(playlist)).toBe(2);
    // Some are nothing but addresses.
    const bare = ['1', '2', '3', '4', '5'].map((n) => `http://a.example.com/${n}.ts`).join('\n');
    expect(recognize(bare)).toMatchObject({ kind: 'm3u', channels: 5 });
  });

  it('is added as it was pasted', () => {
    const built = buildAddArgs({ ...draftOf(recognize(playlist)!, playlist), name: 'Mine' }, { isDesktop: true });
    expect(built.ok && built.value).toEqual({ kind: 'm3u', name: 'Mine', autoRefresh: false, m3u: { origin: 'text', text: playlist } });
  });
});

describe('draftOf fills in the add form', () => {
  const args = (text: string) => {
    const built = buildAddArgs({ ...draftOf(recognize(text)!), name: 'Mine' }, { isDesktop: false });
    return built.ok ? built.value : built.errors;
  };

  it('with what each kind of source needs', () => {
    expect(args('Server: line.northwind.example:8080\nUser: amber77\nPass: k3TTle')).toEqual({
      kind: 'xtream',
      name: 'Mine',
      autoRefresh: true,
      xtream: { serverUrl: 'http://line.northwind.example:8080', username: 'amber77', password: 'k3TTle' },
    });
    expect(args('http://portal.example.com/stalker_portal/c/ 00:1A:79:0A:0B:0C')).toEqual({
      kind: 'stalker',
      name: 'Mine',
      autoRefresh: true,
      stalker: { portalUrl: 'http://portal.example.com/stalker_portal/c/', macAddress: '00:1A:79:0A:0B:0C', isFullPortal: true, headers: {} },
    });
    expect(args('https://lists.example.com/family.m3u')).toEqual({ kind: 'm3u', name: 'Mine', autoRefresh: true, m3u: { origin: 'url', url: 'https://lists.example.com/family.m3u' } });
  });

  it('and every other kind with the parts it shares, so a wrong guess is put right by picking another', () => {
    const link = 'http://line.northwind.example:8080/get.php?username=amber77&password=k3TTle&type=m3u_plus';
    const d = draftOf(recognize(link)!);
    // As a playlist it loads from the very link that was sent.
    expect(d.m3u.url).toBe(link);
    expect(d.stalker.portalUrl).toBe('http://line.northwind.example:8080');
    const other = draftOf(recognize('https://short.example/x7Yq')!);
    expect(other.kind).toBe('m3u');
    expect(other.xtream.serverUrl).toBe('https://short.example/x7Yq');
    expect(draftOf(recognize('http://portal.example.com:8000/c/')!).xtream.serverUrl).toBe('http://portal.example.com:8000');
  });
});

describe('recognize holds for any text', () => {
  const invariant = (f: FoundSource | null) => {
    if (!f) return;
    expect(['m3u', 'xtream', 'stalker']).toContain(f.kind);
    // Something was found, and what was found can be read as an address.
    expect(f.channels !== undefined || [f.address, f.username, f.password, f.mac].some(Boolean)).toBe(true);
    if (f.address) expect(() => new URL(f.address)).not.toThrow();
    if (f.mac) expect(f.mac).toMatch(/^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$/);
  };

  it('never throws', () => {
    fc.assert(fc.property(fc.string({ unit: 'grapheme', maxLength: 300 }), (text) => invariant(recognize(text))), { numRuns: 300 });
    const word = fc.constantFrom('Server', 'User', 'Password', ':', '=', '\n', ' ', 'http://a.example.com', 'http://', 'MAC', '00:1A:79:0A:0B:0C', '/c/', '?username=', '&password=', 'x', '%', '\uE000', '#EXTINF', '**');
    fc.assert(fc.property(fc.array(word, { maxLength: 30 }), (words) => invariant(recognize(words.join('')))), { numRuns: 500 });
  });

  it('finds a login whatever stands around it', () => {
    const name = fc.stringMatching(/^[A-Za-z0-9]{3,12}$/);
    const chatter = fc.array(fc.constantFrom('Hello!', 'Thank you for your order.', 'Valid until 1 March', '🔥🔥🔥', '-----', 'https://t.me/help', 'Enjoy'), { maxLength: 4 });
    fc.assert(
      fc.property(name, name, chatter, chatter, (user, pass, before, after) => {
        const text = [...before, 'Server: http://line.northwind.example:8080', `Username: ${user}`, `Password: ${pass}`, ...after].join('\n');
        expect(parts(text)).toEqual({ ...account, username: user, password: pass });
      }),
      { numRuns: 200 },
    );
  });

  it('stays quick on a long message', () => {
    const start = performance.now();
    recognize('Username '.repeat(20_000));
    recognize(`${'*'.repeat(10_000)}:${' '.repeat(10_000)}`);
    recognize('a.'.repeat(10_000));
    expect(performance.now() - start).toBeLessThan(1500);
  });
});
