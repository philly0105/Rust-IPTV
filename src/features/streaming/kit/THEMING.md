# Theming a streaming service

This guide is for whoever builds one service's look for the Streaming page. It lists what a look is made of, every token it sets, every hook it can style, every variant it can choose and every component it can replace.

## What a look is

When a Streaming tab opens, the shell puts two attributes on `<html>`: `data-service="<id>"` and `data-theme="dark"`. A look redefines the app's design tokens under that selector, so every part of the app on screen takes the look without knowing about it: the kit's chrome and content parts, the `@/ui` buttons, fields, dialogs, menus, toasts, and the player's progress bar. The look then adds CSS against the kit's `data-svc` hooks for what tokens cannot say (shape, spacing, type size, motion), and replaces a component only where the structure itself differs.

A look lives in `src/features/streaming/services/<id>/`:

| File | What it holds |
|---|---|
| `brand.tsx` | `export const brand: ServiceBrand`. The name, the brand colour and its ink, the wordmark as SVG outlines. Tiny: no CSS, no font, no kit import beyond types. It loads with the tab strip, before the look. |
| `index.tsx` | `export const theme: ServiceTheme`. Imports `./theme.css` and `{ brand }` from `./brand`. Loaded when the tab opens, in its own chunk with its CSS and fonts. |
| `theme.css` | The token block, `@font-face` rules, and rules against the hooks. |
| anything else | Component overrides, the entrance animation, tests. |

Start by copying `services/_default/` (the reference look). Each of its three files says at the top what to change.

The loader is forgiving: a folder without `index.tsx`, a module that throws, or a `theme` with missing or unknown values never breaks the tab. Missing fields take defaults, a broken look shows the reference look with the service's brand, and the tab strip falls back to a plain-text name when `brand.tsx` is missing. Do not lean on that: the contrast test fails a look that is incomplete.

## `index.tsx`

```tsx
import './theme.css';
import type { ServiceTheme } from '../../kit';
import { brand } from './brand';

export const theme: ServiceTheme = {
  id: 'netflix',
  brand,
  layout: { topBar: 'overlay', navAlign: 'start', hero: 'billboard', card: 'landscape', continueCard: 'landscape', topRow: 'numbered', caption: 'none' },
  motion: { cardHover: 'expand', hoverDelayMs: 450, heroChange: 'fade', heroDrift: true },
  // components: { TopBar: MyTopBar },
  // Ident: MyIdent,
};
```

### `ServiceLayout`

| Field | Values | What it changes |
|---|---|---|
| `topBar` | `'overlay'`, `'solid'` | Overlay: the bar floats over the banner with a shade behind it, and takes its fill (`--color-bg`) once the page scrolls. Solid: the bar always has its fill and the page starts below it. |
| `navAlign` | `'start'`, `'center'` | Section links right after the wordmark, or centred in the bar. |
| `hero` | `'billboard'`, `'spotlight'`, `'carousel'` | The banner: full-bleed art with the copy at the start edge, a centred spotlight, or large cards with neighbours peeking in. |
| `card` | `'poster'`, `'landscape'` | Card art of ordinary rows. |
| `continueCard` | `'landscape'`, `'poster'` | Card art of the Continue watching row. |
| `topRow` | `'numbered'`, `'plain'` | The top rated row with numerals 1 to 10 beside the posters, or an ordinary row. |
| `caption` | `'always'`, `'hover'`, `'none'` | Title under a card: always, on hover and focus, or never (the title stays in the accessible name). |
| `rowOrder` | `readonly string[]`, optional | Row ids or id prefixes (`'top'`, `'facet-'`, `'year-'`) in the order Home shows them; unlisted rows follow in the core's order. |

### `ServiceMotion`

| Field | Values | What it changes |
|---|---|---|
| `cardHover` | `'lift'`, `'scale'`, `'glow'`, `'expand'` | What a card does under the pointer and on keyboard focus. `'expand'` opens the preview panel after `hoverDelayMs`. |
| `hoverDelayMs` | number, default 450 | Delay before `'expand'` opens. |
| `heroChange` | `'fade'`, `'slide'` | How the banner changes slide. |
| `heroDwellMs` | number, default 8000 | How long a banner slide stays. |
| `heroDrift` | boolean | Slow zoom and drift on banner art. |

Reduced motion (the OS setting, or the app's own) turns every one of these off; the kit handles that for its parts.

### `Ident` (entrance animation)

`Ident: ComponentType<IdentProps>` with `{ brand, onDone }`. The frame renders it once per session per service, only when motion is allowed and the Entrance animation setting is on. Call `onDone()` when finished; the host ends it anyway after 1200 ms and on any key or pointer press. Build it from your own wordmark, colours and shapes, in under 1200 ms. Never copy a service's animated logo or sound.

## The token block

```css
:root[data-service='<id>'][data-theme='dark'] {
  color-scheme: dark;
  --color-bg: #000000;
  /* every token below */
}
```

The selector is exactly that, with no nested braces inside the block. Opaque colours are six-digit hex. Layers and glass are `rgb(r g b / a)` with single spaces. Every token is required.

| Token | What it paints |
|---|---|
| `--color-bg` | The page, the solid top bar, the bottom bar. |
| `--color-surface` | Cards' backing, dialogs, menus, inline panels, the search field. |
| `--color-surface-2` | Secondary buttons, toasts, fields on surfaces, panel icon discs. |
| `--color-surface-3` | Hovered secondary buttons, scrollbar thumbs, the top of skeleton banners. |
| `--color-pressed` | Pressed secondary buttons and menu items. |
| `--color-raised` | Raised panels such as the segmented control's thumb. |
| `--color-selected` | Selected list rows and chips. |
| `--color-border` | Edges of operable controls (fields, outlined buttons). 3:1 on every surface. |
| `--color-edge` | Edges of panels and cards: quieter than border. |
| `--color-divider` | Hairlines between sections, the bars' inner edge. Quietest line. |
| `--color-fg` | Body text, titles, icons. |
| `--color-fg-muted` | Secondary text, idle section links, descriptions. |
| `--color-fg-subtle` | Hints, placeholders, captions. Still 4.5:1. |
| `--color-accent` | Accent text and links. Often a lighter tone of the brand colour so it reads at 4.5:1. |
| `--color-accent-hover`, `--color-accent-pressed` | The accent text under the pointer and pressed. |
| `--color-accent-fg` | Text on an `--color-accent` fill. |
| `--color-accent-mark` | Indicators: the current link's underline, the bottom bar's current icon, progress fills (the player's seek bar). |
| `--color-accent-solid` | Fill of primary buttons. The exact brand colour belongs here. |
| `--color-accent-solid-hover`, `--color-accent-solid-pressed` | That fill under the pointer and pressed. |
| `--color-accent-solid-fg` | Text on the primary fill. |
| `--color-danger` | Error text and icons. |
| `--color-danger-solid` (`-hover`, `-pressed`) | Fill of destructive buttons; white text sits on it. |
| `--color-success`, `--color-warning` | Status text and icons. |
| `--color-live`, `--color-live-solid` | Live text, and the LIVE pill's fill (white text). |
| `--color-focus` | The keyboard focus ring everywhere. Keep it visible on every surface. |
| `--color-skeleton`, `--color-skeleton-shine` | Loading placeholders and the band their shimmer sweeps. Set both: the app's default is resolved on `:root`. |
| `--color-logo-plate`, `--color-logo-plate-dark` | Plates behind channel logos. |
| `--color-on-glass`, `--color-on-glass-muted` | Text over artwork and video (banner copy, player controls). |
| `--color-glass-accent`, `--color-glass-accent-fg` | The accent drawn on glass, and its text. |
| `--color-hover`, `--color-active` | State layers laid over any surface. |
| `--color-scrim` | Behind dialogs and sheets. |
| `--color-glow` | The soft halo around the focus ring. |
| `--color-glass`, `--color-glass-strong`, `--color-glass-border` | Panels over artwork (the overlay bar's search field, banner buttons). |
| `--elevation-1`, `--elevation-2`, `--elevation-3` | Shadows: the scrolled bar, menus and toasts, dialogs. |
| `--font-sans`, `--font-display` | Interface and display families, each a full stack ending in system fallbacks. |

Optional: `--font-numeric` (numerals: the numbered row, counts), `--radius-xs` to `--radius-xl` (4, 6, 8, 12, 16 px in the app), `--duration-fast`, `--duration-base`, `--duration-slow` (120, 180, 280 ms).

Leave `--spacing`, `--rail-width`, `--header-height` and the `--animate-*` tokens alone: they are resolved on `:root` or tied to the density setting.

## Rules for the rest of `theme.css`

- Every rule outside the token block starts at `:root[data-service='<id>']` (or `html...[data-service='<id>']`), so it never matches while another service, or none, is on screen.
- Motion (`transition`, `animation`) sits inside `@media (prefers-reduced-motion: no-preference)` and under `html:not([data-reduced-motion='true'])`, for example `html:not([data-reduced-motion='true'])[data-service='netflix'] [data-svc='nav-link'] { transition: color 200ms; }`.
- No `backdrop-filter` anywhere (frosted glass is the `glass-blur` class in markup), no `filter: blur()` over 12px, no `@import`, and no `url()` to anything but the installed `@fontsource` packages or a file in the look's own folder.
- The kit's structural CSS has no weight (every selector inside `:where()`), so your rule always wins without `!important`.
- The app ships Arabic: use logical properties (`inset-inline-start`, `margin-inline-end`, `padding-inline`, `text-align: start`), never `left` and `right`.

## The chrome's hooks

The frame draws `ServiceChrome` around every page of a tab. Attributes marked "flag" are present (empty) or absent; style them as `[data-scrolled]`.

| Hook (`data-svc`) | Element | State attributes |
|---|---|---|
| `chrome` | The whole takeover below the tab strip | `data-top-bar` (`overlay`, `solid`), `data-scrolled` (flag), `data-phone` (flag), `data-service-chrome` (the id). Sets `--svc-top-bar-height`, `--svc-top-bar-offset`, `--svc-bottom-bar-height`. |
| `top-bar-slot` | Holder of the bar: in the flow when solid, absolutely placed when overlay | |
| `top-bar` | `<header>`, the bar itself. It is a size container named `svc-top-bar`. | `data-variant` (`overlay`, `solid`), `data-scrolled`, `data-phone`, `data-has-back` (flags), `data-nav-align` (`start`, `center`) |
| `top-bar` `::before` | The shade behind an overlay bar; fades out when scrolled | |
| `top-bar-inner` | The grid inside the bar: lead, nav, end | |
| `top-bar-lead` | Holds the wordmark link (or, on a phone title page, Back and the title) | |
| `brand-link` | The wordmark's link to Home. Its `font-size` sets the wordmark's height (the mark is 1em tall). | |
| `.svc-wordmark` / `wordmark` | The wordmark element (class on any wordmark; `data-svc="wordmark"` on the text fallback) | |
| `nav` | `<nav>` of the section links | |
| `nav-list`, `nav-item` | `<ul>`, `<li>` | |
| `nav-link` | Each section link; `::after` is the current-link underline | `data-current` (flag), `data-nav-id` (`home`, `series`, `movies`, `my-list`), `aria-current="page"` |
| `nav-label` | The link's text | |
| `top-bar-end` | Holds the page context, search, actions and exit | |
| `page-context` | Back and the page title | `data-has-back`, `data-phone` (flags) |
| `back`, `back-icon`, `back-label` | The Back button, its arrow, its text (hidden on phones) | |
| `page-title` | `<p>` with the page's title | |
| `search` | `<form role="search">` | `data-current`, `data-filled`, `data-compact` (flags) |
| `search-icon`, `search-input` | The magnifier and the field (`data-page-search=""`, so `/` and Ctrl+F focus it) | |
| `top-bar-actions` | The page's own header actions | |
| `exit`, `exit-icon`, `exit-label` | Leaves the takeover. The label is visually hidden by default; unhide it to draw a text button. | |
| `page` | The page area (`relative min-h-0 flex-1`); pages scroll inside it | |
| `bottom-bar-slot` | Fixed to the bottom on phones, at the app tab bar's height | |
| `bottom-bar` | The phone `<nav>`; carries `data-toast-avoid` so toasts sit above it | |
| `bottom-bar-list`, `bottom-bar-cell` | `<ul>` (a grid, one column per item), `<li>` | |
| `bottom-bar-item`, `bottom-bar-icon`, `bottom-bar-label` | Each link (Home, Series, Movies, My List, Search), its icon, its label | `data-current` (flag), `data-nav-id` (also `search`) |

Behaviour worth knowing:

- Below 60rem of bar width the search field folds to its icon until it takes focus or holds words. Restyle the folded state with `@container svc-top-bar (max-width: 60rem)`.
- With an overlay bar, pages pad their first content by `var(--svc-top-bar-offset)` (the bar's measured height when overlay, 0 when solid); a banner runs under the bar instead.
- `useChromeScroll()` from the kit gives pages `{ scrolled, report }`. The chrome already hears every vertical scroller inside the page area; `report(scrollTop)` is only for scrolling that is not an element's.
- On a phone the section links leave the top bar for the bottom bar, the search field shows in the top bar only on the search page, and a title page puts Back and its title in place of the wordmark.
- SVG wordmarks should paint with `fill="currentColor"` so `brand-link`'s `color` reaches them.

### Restyling the top bar from CSS

```css
:root[data-service='netflix'] [data-svc='top-bar'][data-scrolled] {
  background-color: #141414;
}
:root[data-service='netflix'] [data-svc='nav-link'] {
  padding: 0;
  font-size: calc(14rem / 15);
}
:root[data-service='netflix'] [data-svc='nav-link']::after {
  display: none;
}
:root[data-service='netflix'] [data-svc='nav-link'][data-current] {
  font-weight: 700;
}
```

A pill-shaped centred nav, a text Exit button and a rounded search field are all reachable the same way: `nav-list` as the track, `nav-link[data-current]` as the thumb, `exit-label` unhidden.

## States

`PageSkeleton` (`variant: 'home' | 'grid'`, optional `label`), `EmptyPanel` (`title`, `description`, `action`, `secondaryAction`, `icon`, `size: 'page' | 'inline'`) and `ErrorPanel` (`title`, `description`, `retry`, `action`, `icon`, `size`) take every word through props.

| Hook | Element | State attributes |
|---|---|---|
| `page-skeleton` | The skeleton page | `data-variant` |
| `skeleton-hero`, `skeleton-hero-copy`, `skeleton-actions`, `skeleton-row`, `skeleton-cards`, `skeleton-grid-page`, `skeleton-grid` | Its layout | |
| `skeleton-block` | Every placeholder shape; `::after` is the shimmer | `data-shape` (`title`, `line`, `line-short`, `button`, `heading`, `card`) |
| `empty-panel`, `error-panel` | The panels (the error panel is `role="alert"`) | `data-size` (`page`, `inline`) |
| `panel-icon`, `panel-title`, `panel-description`, `panel-actions`, `panel-action`, `panel-action-secondary` | Their parts | |

## Override points

`components` replaces a kit component. Each override receives exactly the props of the part it replaces, and must keep its roles, labels and keyboard behaviour.

### `TopBar: ComponentType<TopBarProps>`

| Prop | Type | Meaning |
|---|---|---|
| `service` | `ServiceId` | The tab. |
| `nav` | `readonly ChromeNavItem[]` | `{ id, label, to, current }` for Home, Series, Movies, My List. |
| `search` | `ChromeSearch` | `{ value, onChange, onSubmit, label, placeholder, current, to }`. Give the input `data-page-search=""`. |
| `exit` | `{ label, onClick }` | Leaves the takeover. |
| `labels` | `{ navigation, back }` | Accessible names for the nav and the Back button. |
| `phone` | `boolean` | Phone layout: no section links in the top bar. |
| `page` | `TopBarPage \| null` | `{ title, back?: { label, onClick }, actions? }` from the shell header. |
| `scrolled` | `boolean` | The page area has scrolled from the top. |
| `overlay` | `boolean` | `layout.topBar === 'overlay'`. |
| `navAlign` | `'start' \| 'center'` | `layout.navAlign`. |

The kit's `TopBar` is exported from the kit, so an override can wrap it rather than start over.

### `BottomBar: ComponentType<BottomBarProps>`

| Prop | Type | Meaning |
|---|---|---|
| `service` | `ServiceId` | The tab. |
| `nav` | `readonly ChromeNavItem[]` | The section links. |
| `search` | `ChromeSearch` | Its `to` and `label` make the Search item. |
| `labels` | `{ navigation }` | The nav's accessible name. |

The slot around it stays fixed to the bottom at the app tab bar's height; style the bar to fill it.

Content overrides (`HeroLayout`, `RowHeader`, `TitleCard`, `PreviewPanel`, `BrandTile`) are listed in the content section below.

## Fonts and wordmarks

Interface type comes only from the installed `@fontsource` packages (the run's dependency list: Hanken Grotesk, Nunito Sans, Source Sans 3, Outfit, Albert Sans, Plus Jakarta Sans, DM Sans, Montserrat, Manrope, Figtree, Lato, Bebas Neue, plus the app's Inter and Barlow Semi Condensed). Write plain `@font-face` rules in `theme.css`, the way `src/styles/fonts.css` does: the package's own family name, `font-display: swap`, `src: url('@fontsource-variable/<family>/files/<file>.woff2')`, and the package's `unicode-range` for latin and latin-ext at least. Vite bundles the files into the look's chunk; nothing is fetched from outside.

The wordmark is the service's name set in an open-licensed typeface (SIL OFL or Apache 2.0), converted to SVG outlines, so no font loads for it. Letter-spacing, weight, case and one simple geometric accent are fine. Never trace or embed an official logo or symbol, and never use a service's own typeface. Name the typeface and its licence in a comment in `brand.tsx`.

Two tools sit outside the repository, in the run folder `C:/Users/aideo/.claude/nuts-runs/streaming-20261218-0225/tools/`:

- `wordmark.mjs --font <.woff/.woff2/.ttf/.otf> --text "NAME" [--size 100] [--letter-spacing 0]` prints a `viewBox` and path data. Static-weight fonts for it are in that folder's `node_modules/@fontsource/<family>/files/`.
- `shot.mjs --url <url> --out <file.png> [--width 1280] [--height 800] [--wait-for <selector>] [--hover <selector>] [--scroll-to <selector>] [--reduced-motion]` captures a page with Edge. Run it from the repository root.

A wordmark component takes `{ className, title }`: put `className` on the `<svg>`, size it `height: 1em` (`.svc-wordmark` does), fill with `currentColor`, and set `role="img"` and `aria-label={title}` only when `title` is given (otherwise `aria-hidden`).

## Contrast

`src/features/streaming/test/contrast.test.ts` reads every `services/*/theme.css` and `brand.tsx` and checks:

- the selector, the full token list and the value formats;
- `fg`, `fg-muted`, `fg-subtle`, `accent`, `danger`, `success`, `warning`, `live` on `bg`, `surface`, `surface-2`, `surface-3`: 4.5:1;
- `fg`, `fg-muted` on `selected` and `raised`: 4.5:1;
- `accent-fg` on `accent`; `accent-solid-fg` on `accent-solid` and its hover and pressed; white on `danger-solid` and `live-solid`: 4.5:1;
- `border`, `focus`, `accent-mark` on the four surfaces: 3:1;
- `on-glass` and `on-glass-muted` on `glass` and `glass-strong`, composited over black and over white: 4.5:1; `glass-accent-fg` on `glass-accent`: 4.5:1;
- `brand.ink` on `brand.color`: 4.5:1;
- scoping, motion guards, `backdrop-filter`, blur, `@import` and `url()` as listed above.

Run it with `pnpm vitest run src/features/streaming/test/contrast.test.ts`. A failure names the look and every problem at once, for example `fg-subtle on surface-3 is 4.12:1, needs 4.5`.

## The gallery

`/streaming/preview/<id>` in the dev server (`pnpm exec vite --port <port> --strictPort`) shows the look's chrome around every gallery section, from fixture data with no backend. `?state=ready|loading|empty|error` switches the content sections' state. The kit's sections show the top bar in each layout variant (overlay at the top and scrolled, solid, centred, a narrow window, a title page, searching, the phone forms and the bottom bar), buttons and fields, a dialog, a menu and toasts drawn in place (buttons open the real ones), the page skeletons, and the empty and error panels.

Capture it at both sizes:

```
node C:/Users/aideo/.claude/nuts-runs/streaming-20261218-0225/tools/shot.mjs --url http://localhost:<port>/streaming/preview/<id> --out desk.png --wait-for "[data-svc=chrome]"
node C:/Users/aideo/.claude/nuts-runs/streaming-20261218-0225/tools/shot.mjs --url http://localhost:<port>/streaming/preview/<id>?state=loading --out phone.png --width 390 --height 844 --wait-for "[data-svc=chrome]"
```

The page area scrolls inside the chrome, so use `--scroll-to "#<section id>"` to reach a section (the kit's ids: `chrome-bars`, `chrome-controls`, `chrome-overlays`, `states-skeleton`, `states-panels`).

A section is a file in `kit/gallery/sections/` exporting `section: GallerySection` (`{ id, title, order, render(ctx) }`, where `ctx` is `{ service, theme, state, phone }`).

## Checklist

- [ ] `brand.tsx`: `id`, `name` (the brand name as written in `SERVICE_NAMES`), `color`, `ink`, an outlined `Wordmark` (and `Mark` if the name is long), typeface and licence named.
- [ ] `index.tsx`: `layout` and `motion` chosen from a study of the service, `id` and `brand` set.
- [ ] `theme.css`: the token block with every token, then everything else under `:root[data-service='<id>']`.
- [ ] Brand colour at full strength in fills (`accent-solid`, marks), a readable tone in `accent`.
- [ ] Focus ring visible on every surface of the look.
- [ ] Fonts from `@fontsource` only, with `font-display: swap` and unicode ranges.
- [ ] Motion inside the reduced-motion guard; the `Ident` under 1200 ms and absent under reduced motion.
- [ ] Logical properties only.
- [ ] The contrast test passes.
- [ ] Gallery captures at 1280x800 and 390x844 in every state, no sideways scroll.
- [ ] Overrides only where CSS on the hooks cannot reach.

<!-- B3-content: content section begins. Owned by the content builder; the rest of this file is the kit's. -->

## Content parts

The banner, rows, cards, preview panel, brand tiles and grid: their hooks, variants and override props are described here by the content builder.

<!-- B3-content: content section ends. -->
