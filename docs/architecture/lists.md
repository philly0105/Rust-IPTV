# Custom lists

- A `lists.*` command that returns an error writes nothing and emits no `lists.changed`, including `lists.create` when an item names a missing source.
- Do not assume list ids are UUIDs. `lists.create` makes UUIDs, but a backup import keeps the backup's id when it is free, and that id can be any trimmed, non-blank string of up to 128 characters.
- `lists.reorder` requires every list id exactly once only because lists are never hidden. If lists become hideable, switch it to the slot rule `lists.reorderItems` uses, since the UI cannot send ids it never saw.
