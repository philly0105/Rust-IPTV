# Remote control

## Channel list

- An unlock running out refills the phone's channel list through `remote::channels_may_have_changed`, as a lock or unlock does.

## HTTP

- Log access-guard rejections with method, path and reason only, never headers, cookies or bodies.

## LAN mode and pairing

- The default QR address ignores the default route, because `if-addrs` exposes no gateways and reading routes would need the IP Helper API. A VPN adapter with a neutral name and a range that sorts first can therefore become the default; the address picker in Settings is the way out.
- Accepted risk: the session cookie is scoped by host, not port, and the page is plain HTTP. A phone on another network where the same private IP belongs to a different machine sends the token to that machine, and a peer sniffing the home Wi-Fi can read it. The token only works on this app's listener, and Revoke or Reset pairing cuts it off.
