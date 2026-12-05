# Design system

Rules for building screens with the kit in `src/ui` and the tokens in `src/styles`.

## Kit components

- Player code imports kit modules by single file (`@/ui/Tooltip`), never through the `@/ui` barrel, to keep the player chunk small.
- No feature hand-rolls a segmented control, filter chip, watched mark, LIVE pill, back button, tooltip or search field. Use `SegmentedControl`, `FilterChip`, `WatchedChip`, `LivePill`, `BackButton`, `Tooltip` and `SearchInput`.
- Use `Tabs` when the choice switches a panel and `SegmentedControl` when it sets a value.
- Chips that only inform (where a list's channels come from) are not filter chips. Show the source's `SourceMonogram` with the count instead.
- Every `ProgressBar` takes a `label`, unless it is `decorative` inside a control whose name already gives the share.
- Keep a native `title` only for text cut by truncation and for the reason on a disabled button, which gets no pointer events. Everything else gets the kit `Tooltip`.

## Colour

- `border-border`, the 3:1 control border, goes on form controls only, never on a container (card, panel, dialog, menu, chip): it turns the dark theme into a wireframe.
- Selection is the neutral `bg-selected` fill plus `tuning-tick`, never an amber wash such as `bg-accent/10`.
- Bars, ticks and dots use the mark tone (`bg-accent-mark`), because the deep text tone drawn as a bar reads as brown in light. One still written `bg-accent` moves to the mark tone when its file is next touched.
- Focus styles use `ring-focus` or `outline-focus`, never `ring-accent`.

## Glass

- Glass stays dark in every theme, so nothing on it uses theme text or accent colours (`text-fg*`, `text-accent`, `bg-accent-mark`). Use `text-on-glass*`, `bg-glass-accent` and `GLASS_FOCUS`.
- Buttons over the picture use the player's `glassButton`, because the kit `Button` has no glass variants.

## Type and motion

- A new `@theme` text size must also be registered in `src/ui/cn.ts`, or `cn()` treats it as a colour.
- Every `animate-*` utility goes behind `motion-safe:`.
- Never put `maximum-scale` in the viewport meta: it blocks pinch zoom on Android.

## Pages and headers

- A page root does not pad itself (`px-6`) or centre itself (`mx-auto max-w-…`). It uses `Page`, so its content starts on the header title's line and shares the title's left edge.
- A header's title is the page as the rail or tab bar names it (Live TV, Radio, TV guide, Movies), or the thing the page is about (a list, a category, a title).
- The subtitle is the scope from wide to narrow, joined by ` · `: the source (only when more than one is set up), then the group, then the count.
- A count always carries its noun through a plural key ("106 channels"), never a bare number.
- Where the count is the whole page (Live TV's All channels), it stands alone rather than repeat the noun.
- Leave a zero count out over an empty state that already says so.

## Channel names

- Every place that shows a channel's name as text draws `ChannelName`, so a channel reads one way across the app.
- Accessible names, live regions and toasts that name a channel use `plainChannelName`, because screen readers spell out the provider's raw form ("US| ESPN HD"). Only tooltips, menus, copy actions and sort keys keep the raw name.
