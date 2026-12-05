# Settings

## Writing settings

- Only the settings module writes the `settings` row. Other modules call `settings::update` or `settings::save`; a direct write would skip validation, the `state.settings` refresh and `settings.changed`.
- Every settings writer takes the settings write lock, so two concurrent patches cannot lose each other's fields.
- Never log the settings document: it holds `tmdb.apiKey`.

## Changing a default

- A changed default reaches only stored documents that lack the field. Every save writes every field, so existing installs keep the old value.
- To move existing installs, add a migration that rewrites the stored value, as migration 0023 did for `streamFormat`. It also moves users who chose the old value on purpose; they have to pick it again.
