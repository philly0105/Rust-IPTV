# Remote control

## Channel list

- The core fills the phone's channel list with the readers' filters (hidden groups and channels, parental hide mode), so these events must refill it through `remote::channels_may_have_changed`: `parental.changed` (lock, unlock, an unlock running out), `channels.changed` for the published source, `sources.changed` reporting a new catalog or a removal, and `catalog.setCategoryHidden`.

## Playback

- The remote core never changes playback itself. HTTP commands only become `remote.command` app events that the UI applies, which lets the same server work in the desktop shell and in PWA server mode.

## HTTP

- Every response carries `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` and `X-Frame-Options: DENY`.
- The remote page's CSP allows inline script and style only, and `connect-src 'self'`.
- Log access-guard rejections with method, path and reason only, never headers, cookies or bodies.

## LAN mode and pairing

- The default QR address ignores the default route, because `if-addrs` exposes no gateways and reading routes would need the IP Helper API. A VPN adapter with a neutral name and a range that sorts first can therefore become the default; the address picker in Settings is the way out.
- Keep paired devices in `app_state` (key `remote_paired_devices`). `app_state` is not exported, so token hashes never reach settings, backups or exports.
- Accepted risk: the session cookie is scoped by host, not port, and the page is plain HTTP. A phone on another network where the same private IP belongs to a different machine sends the token to that machine, and a peer sniffing the home Wi-Fi can read it. The token only works on this app's listener, and Revoke or Reset pairing cuts it off.
