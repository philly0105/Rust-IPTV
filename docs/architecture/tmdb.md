# TMDB enrichment

## Attribution

- Every screen that shows TMDB data must carry this notice: "This product uses the TMDB API but is not endorsed or certified by TMDB."

## Errors and caching

- Upstream failures (network, auth, rate limit, or 5xx after retries) reach the caller as an `RpcError`, never as `null` or `[]`, so the UI can tell "no match" apart from "TMDB is down".
- The one exception: once a provider `tmdbId`'s details are contradicted, a failed title search, or a failed details fetch for the id it finds, returns `null`.
- Never cache a fetch error, in memory or in SQLite. Only a real miss becomes a negative cache row.

## Secrets

- Log only the API path of a TMDB request, never the key or the full URL, which carries a v3 key as the `api_key` query parameter.
