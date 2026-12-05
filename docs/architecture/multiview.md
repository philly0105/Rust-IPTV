# Multi-view

Rules for the multi-view wall in `src/features/multiview/`.

- A failed tile retries by itself on the browser's `online` event only when its error class is offline, network or timeout.
- The label strip and status pills stay on screen over up to four playing videos, so they use the solid `GLASS` with no backdrop blur. Only the hover tools and the error and lock panels use `GLASS_BLUR`.
- Every key the wall handles on a focused tile (arrows, Home/End, Enter/Space, Delete/Backspace, R, S, Z) needs an entry in `DOCUMENTED_SHORTCUTS` with area `Multi-view` and its `multiview:` descKey. These keys bypass the shortcut registry, so the `?` overlay shows only the ones that list names.
