# Playlist backup

## Secrets

- Export the Stalker `password`, `stalkerSignature1` and `stalkerSignature2` only when `includeSecrets` is true.
- The remote pairing token is a secret and never goes into a backup.
- Nothing in the backup module logs a connection or a secret, because M3U and guide URLs can carry credentials.
