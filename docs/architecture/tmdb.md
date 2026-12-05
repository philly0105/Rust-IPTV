# TMDB enrichment

## Attribution

- Every screen that shows TMDB data must carry this notice: "This product uses the TMDB API but is not endorsed or certified by TMDB."

## Errors

- A network failure or a rate limit reaches the caller as an `RpcError`, never as `null` or `[]`.
- Once a provider `tmdbId`'s details are contradicted, a failed title search, or a failed details fetch for the id it finds, returns `null` instead of an `RpcError`.
