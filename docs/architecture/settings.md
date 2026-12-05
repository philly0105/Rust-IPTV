# Settings

## Writing settings

- `settings::save` and `settings::reset` take the settings write lock as `settings::update` does, so concurrent writes cannot lose each other's fields.
- Code outside `settings/` and `state.rs` must not log the settings document either: it holds `tmdb.apiKey`.

## Changing a default

- A changed default reaches only stored documents that lack the field. Every save writes every field, so existing installs keep the old value.
- To move existing installs, add a migration that rewrites the stored value, as migration 0023 did for `streamFormat`. It also moves users who chose the old value on purpose; they have to pick it again.
