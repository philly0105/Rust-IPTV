# Tsrust IPTV for Roku

A sideloadable Roku channel that does what the Tsrust IPTV desktop app does, as far as a Roku can,
with no server: it loads M3U playlists, Xtream Codes accounts and Stalker portals itself and is
driven entirely by the Roku remote. [docs/design.md](docs/design.md) is the design every part is
built against.

Status: the foundation is in place (navigation, the provider and guide workers, storage, the look
and a demo source). The screens and the M3U, Xtream and Stalker clients are being built; until
they land, a screen shows "Coming soon" and only the demo source loads.

## On the remote

- **Left** from the leftmost column opens the menu (Home, Live TV, Guide, Movies, Series, Search,
  Library, Sources, Settings); **Right** or **Back** closes it.
- **Back** goes back a screen, to Home from another menu screen, and asks before leaving the
  channel on Home.
- **\*** (Options) opens a menu for whatever is focused. In Search it opens the Roku keyboard,
  which takes voice on remotes with a microphone.
- **Rewind / Fast forward** jump a page in lists.
- Every screen shows its keys along the bottom.

## Trying it without a provider

On first start the channel offers **Try the demo**: a built-in source with a few live channels,
movies and a series made of public test streams, so every screen can be tried without an IPTV
account.

## What plays

Roku plays HLS (`.m3u8`), DASH, MP4 and MKV. Xtream live channels and catch-up are asked for HLS.
Other `.ts` addresses (common in M3U playlists) are tried once; when the Roku can't play one, the
player says so.

## Privacy

The channel has no telemetry, analytics or account. It connects to the sources you add (their
playlist, guide and portal addresses, and the streams, logos and posters they list) and, only
when you add the demo source, to the public test streams it plays: Apple's HLS examples
(devstreaming-cdn.apple.com), Mux (test-streams.mux.dev), Unified Streaming
(demo.unified-streaming.com) and Google's sample videos and images (storage.googleapis.com). Your
sources, logins, favorites, history and settings stay in the channel's private storage on the
Roku; catalogs and guide data are kept in its cache. Nothing it logs to the debug console contains
stream addresses, user names, passwords, tokens or MAC addresses.

## Build

The **Roku channel** workflow runs the tests and builds the zip on every push that touches
`roku/`, and uploads it as the `tsrust-iptv-roku` artifact. To build it yourself you need Node.js
24:

```sh
cd roku
npm ci
npm test         # the lib tests in the BrightScript interpreter, no Roku needed
npm run build    # checks every file with bsc and writes out/tsrust-iptv-roku.zip
```

`npm test -- store` runs only the test files whose name holds "store". `python
scripts/make-images.py` (needs Pillow) redraws the menu glyphs, focus shapes and spinner in
`app/images`.

## Install on a Roku (sideload)

1. **Turn on developer mode.** With the Roku remote, press **Home** three times, **Up** twice, then
   **Right, Left, Right, Left, Right**. The Developer Settings screen shows the Roku's address
   (such as `http://192.168.1.60`). Choose **Enable installer and restart**, read and accept the
   developer agreement, and set a web server password. The Roku restarts.
2. **Upload the zip.** On a computer on the same network, open the address from step 1 in a
   browser and sign in as `rokudev` with that password. Choose **Upload**, pick
   `tsrust-iptv-roku.zip`, then **Install with zip** (**Replace with zip** for an update).
3. The channel starts right away and stays on the Home screen as the developer channel. A Roku
   holds one developer channel at a time; it survives restarts.

## How it fits together

- `app/components/MainScene.*`: the router (screen stack, menu, key hints, player and dialog
  layers, toasts), start-up, and background refresh of stale sources.
- `app/components/tasks/CatalogTask.*`: the one worker that talks to providers, one request at a
  time (IPTV panels count every open request against the account's connection limit).
  `EpgTask.*` does the same for guide data.
- `app/components/screens/`: one component per screen, all built on `BaseScreen`.
- `app/components/widgets/`: the shared pieces (menu, buttons, dialogs, list items, spinner).
- `app/components/lib/`: plain BrightScript logic, tested in the interpreter by `tests/*.test.brs`.
