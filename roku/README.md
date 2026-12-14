# Tsrust IPTV for Roku

A sideloadable Roku channel that plays Live TV from your Tsrust IPTV server. Roku can't run the
web page the Fire TV app shows, so this is a native SceneGraph channel that talks to the server's
own API: it lists sources, groups and channels with the programme on now, and plays a channel
full screen through the server's media proxy (`/api/proxy`), which applies each source's request
headers.

## On the remote

- **Up / Down / Left / Right:** move through sources (when there are several), groups and channels.
- **OK:** play the focused channel.
- **While a channel plays:** Up is the next channel and Down the previous one, wrapping at the
  ends of the group (Fast forward / Rewind do the same). OK shows the channel banner, Play/Pause
  pauses, Back returns to the list.
- **Back** in the list steps back a column, then closes the channel.
- **\*** (Options): the server setup screen.

## What plays

Roku plays HLS (`.m3u8`), DASH, MP4 and MKV, but not raw MPEG-TS over plain HTTP.

- **Xtream sources:** the channel asks the server for HLS, so they play.
- **Stalker sources:** play when the portal hands out HLS.
- **M3U playlists:** channels whose address ends in `.m3u8` play; channels whose address ends in
  `.ts` show "Roku can't play this channel's stream type" instead. Addresses with no extension
  are tried as HLS.
- **Parental controls:** in Hide mode locked channels aren't listed, as in the app. In Ask mode a
  locked channel is refused (there is no PIN entry on the TV); unlock it in the app first.

## Build

The **Roku channel** workflow runs the tests and builds the zip on every push that touches
`roku/`, and uploads it as the `tsrust-iptv-roku` artifact. To build it yourself you need Node.js:

```sh
cd roku
npm ci
npm test         # Logic.brs tests in the BrightScript interpreter, no Roku needed
npm run build    # checks every file with bsc and writes out/tsrust-iptv-roku.zip
```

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

## Connect to the server

On first start the channel asks for the server's address, the one you open in a browser on your
computer, such as `http://192.168.1.20:7180`. If the server sits behind Caddy with a password
(`deploy/`), add its user name (`tv` unless you changed it) and password. They stay in the
channel's private storage on the Roku. Press **\*** to change them later.

The server has to accept the address's host name: an IP address always works, a name has to be in
`IPTV_ALLOWED_HOSTS`. For `https://`, the certificate has to come from a public authority (for
example Tailscale Serve or Let's Encrypt); Caddy's `tls internal` certificates don't work on a
Roku. On the home network plain `http://` works.

## How it fits together

- `app/components/MainScene.*`: the setup screen, the lists and the player.
- `app/components/RpcTask.*`: one HTTP call to the server (`POST /api/rpc/{cmd}`), off the render
  thread. It never logs URLs, since stream addresses can carry provider credentials.
- `app/components/lib/Logic.brs`: the decisions that need no Roku (addresses, proxy URLs, stream
  formats, keys, parental checks), covered by `tests/logic.test.brs`.
- The calls are the ones the web app's TV mode makes: `sources.list`, `catalog.categories`,
  `catalog.channels` (pages of 200), `epg.nowNext`, `parental.status` and `parental.check`, then
  `xtream.streamUrl` (with `autoFormat: "m3u8"`), `stalker.streamUrl` or `catalog.item`.
