# Server mode (`crates/iptv-server`)

## Security

- Server mode sends no CORS headers; it is same-origin only.
- RPC failures and refusals are logged with the command name and error message only, never the request args.
- HTTP request tracing records method and path only. Proxy query strings carry stream URLs with credentials, so they are never logged.
- Every `/api/proxy` response, errors included, carries `Content-Security-Policy: sandbox; default-src 'none'` and `nosniff`, so upstream content never runs as a page on the app's origin.
- `/api/files` answers 404 when the row's path is not a regular file, including a directory or a symlink.

## Proxy

- The HLS rewriter never carries `park=1` into rewritten segment URLs. hls.js never sends `release=1`, so a segment it drops at a stop or a zap would park and keep holding the provider's connection.

## Compression

- Only `POST /api/rpc/{cmd}` and the UI fallback go through the compression layer. `/api/events`, `/api/proxy`, `/api/img`, `/api/files` and `/api/recordings` stay outside it: they are streams, byte ranges or media that is already compressed.

## Service worker

- The service worker is registered only in the web build, never in the Tauri app.
- The service worker never answers `/api/*` requests.

## HTTPS and secure context

What plain HTTP turns off in the browser is explained in [deploy/README.md](../../deploy/README.md#why-https).

- Keep this heading's text: the insecure-context toast (`src/shell/SecureContextNotice.tsx`) links to its slug, `https-and-secure-context`.
- Do not exempt `/api/events` from the reverse proxy's password to work around Safari's reported missing credentials on WebSocket upgrades behind basic auth. A non-browser client can send any `Origin`, so the event stream would be open to anyone who can reach the proxy. Use a cookie login, such as Caddy's `forward_auth`, instead.
