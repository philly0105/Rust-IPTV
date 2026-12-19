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
| `pageMs` | number, default 450 | Length of a row's page slide when an arrow is pressed. Up to 2000. |
| `pageEase` | `[x1, y1, x2, y2]`, default `[0.4, 0, 0.2, 1]` | Curve of that slide, as `cubic-bezier()` control points. x1 and x2 stay within 0 to 1; anything else falls back to the default. |

Reduced motion (the OS setting, or the app's own) turns every one of these off; the kit handles that for its parts. A page slide then jumps straight to the next page.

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
| `--color-accent-mark` | Indicators: the current link's underline, the bottom bar's current icon. |
| `--color-accent-solid` | Fill of primary buttons, and progress fills: the Continue cards' bar and, inside a tab, the player's seek bar and its thumb (`chrome.css` points the seek bar's `--color-accent` here). The exact brand colour belongs here. |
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
| `chrome` | The whole takeover below the tab strip | `data-top-bar` (`overlay`, `solid`), `data-scrolled` (flag), `data-phone` (flag), `data-short` (flag: the window is 520px tall or less, so the tab strip slims and the phone bottom bar shows icons only), `data-bars-away` (flag: in a short window, the page is being read downwards, so the tab strip and top bar have slid up and the bottom bar down), `data-service-chrome` (the id). Sets `--svc-top-bar-height`, `--svc-top-bar-offset`, `--svc-bottom-bar-height`, `--svc-scrollbar` and `--svc-gutter-end` (see One gutter below). |
| `top-bar-slot` | Holder of the bar: in the flow when solid, absolutely placed when overlay | |
| `top-bar` | `<header>`, the bar itself. It is a size container named `svc-top-bar`. | `data-variant` (`overlay`, `solid`), `data-scrolled`, `data-phone`, `data-has-back`, `data-searching` (flags; `data-searching` is the phone search page, where Back and the field share the bar and the page title is hidden), `data-nav-align` (`start`, `center`), `data-fold` (`search`, `labels`, `nav`; absent when everything fits; see Folding below) |
| `top-bar` `::before` | The shade behind an overlay bar; fades out when scrolled | |
| `top-bar-inner` | The grid inside the bar: lead, nav, end. Not capped: it runs from gutter to gutter at every width, and keeps the page scroller's scrollbar room at its end (`margin-inline-end`). | |
| `top-bar-lead` | Holds the wordmark link (or, on a phone title page, Back and the title) | |
| `brand-link` | The wordmark's link to Home. Its `font-size` sets the wordmark's height (the mark is 1em tall). | |
| `.svc-wordmark` / `wordmark` | The wordmark element (class on any wordmark; `data-svc="wordmark"` on the text fallback) | |
| `nav` | `<nav>` of the section links | |
| `nav-list`, `nav-item` | `<ul>`, `<li>` | |
| `nav-link` | Each section link; `::after` is the current-link underline | `data-current` (flag), `data-nav-id` (`home`, `series`, `movies`, `my-list`), `aria-current="page"` |
| `nav-label` | The link's text | |
| `nav-fold` | `<nav>` that stands in for `nav` when the bar folds to `nav`; `hidden` at every other step | |
| `nav-fold-button` | The disclosure button: the current section's name and a chevron (a menu icon, `nav-fold-menu-icon`, when no section is current) | `data-open` (flag), `aria-expanded` |
| `nav-fold-label`, `nav-fold-icon` | The button's section name and its chevron (turned while open) | |
| `nav-fold-list`, `nav-fold-item` | `<ul>` of the section links that opens under the button, `<li>` | |
| `nav-fold-link` | Each section link in that list | `data-current` (flag), `aria-current="page"` |
| `top-bar-end` | Holds the page context, search, actions and exit | |
| `page-context` | Back and the page title | `data-has-back`, `data-phone` (flags) |
| `back`, `back-icon`, `back-label` | The Back button, its arrow, its text (hidden on phones) | |
| `page-title` | `<p>` with the page's title | |
| `search` | `<form role="search">` | `data-current`, `data-filled`, `data-compact` (flags) |
| `search-icon`, `search-input` | The magnifier and the field (`data-page-search=""`, so `/` and Ctrl+F focus it) | |
| `top-bar-actions` | The page's own header actions | |
| `exit`, `exit-icon`, `exit-label` | Leaves the takeover. The label is visually hidden by default; unhide it to draw a text button. | |
| `page` | The page area (`relative min-h-0 flex-1`); pages scroll inside it. Sets `--page-gutter` to the look's `--svc-gutter`, so the app's own movie and series pages pad by the look's gutter here. | |
| `bottom-bar-slot` | Fixed to the bottom on phones, at the app tab bar's height | |
| `bottom-bar` | The phone `<nav>`; carries `data-toast-avoid` so toasts sit above it | |
| `bottom-bar-list`, `bottom-bar-cell` | `<ul>` (a grid, one column per item), `<li>` | |
| `bottom-bar-item`, `bottom-bar-icon`, `bottom-bar-label` | Each link (Home, Series, Movies, My List, Search), its icon, its label | `data-current` (flag), `data-nav-id` (also `search`) |

Behaviour worth knowing:

- Below 60rem of bar width the search field folds to its icon until it takes focus or holds words. Restyle the folded state with `@container svc-top-bar (max-width: 60rem)`.
- Folding: the bar measures itself and writes `data-fold` on `top-bar`, one step at a time until nothing overlaps. `search`: the field shows only its icon until it has focus or words. `labels`: also, header actions that have an `aria-label` hide their visible words. `nav`: also, `nav` is hidden and `nav-fold` shows, Back keeps only its arrow and the page title is hidden. A look that changes bar widths gets the right step for free, because the bar measures again on resize, font load and word changes.
- Short windows: the tab strip writes its height to `--svc-tabs-height` on the frame (`[data-streaming-frame]`). With `data-bars-away` on `chrome`, the frame pulls the strip up by that height and the top bar by `--svc-top-bar-height`. Scrolling up, reaching the top, a new page or focus moving into a bar brings them back.
- With an overlay bar, pages pad their first content by `var(--svc-top-bar-offset)` (the bar's measured height when overlay, 0 when solid); a banner runs under the bar instead.
- `useChromeScroll()` from the kit gives pages `{ scrolled, report }`. The chrome already hears every vertical scroller inside the page area; `report(scrollTop)` is only for scrolling that is not an element's.
- On a phone the section links leave the top bar for the bottom bar, the search field shows in the top bar only on the search page, and a title page puts Back and its title in place of the wordmark.
- SVG wordmarks should paint with `fill="currentColor"` so `brand-link`'s `color` reaches them.

### One gutter

Everything in a tab starts and ends on one pair of lines, the look's `--svc-gutter` (the kit's default is the app's `--page-gutter`: 1rem on phones, 1.5rem from 40rem, 2rem from 64rem), at every width from 390 px to 2560 px:

- The top bar pads by it on both sides. Its contents are not capped or centred, so on a wide screen the wordmark and Exit stay over the banner copy and the rows' ends.
- Home's banner copy, row headings and the first card of each row start on it; See all and the page marks end on it.
- See all, Search and My List pad their heading and their grid once, by the same gutter: the grid adds no padding of its own, so its first card sits under the heading's first letter, and the sort control ends over the last column.
- The movie and series pages pad by it too (the page area sets `--page-gutter` to it), so their poster, headings and rows start under the wordmark; their 120rem cap is lifted inside a tab.
- Loading skeletons stand on the same lines, so nothing moves sideways when the titles arrive.

A page scroller keeps its scrollbar's room even when its page fits (`scrollbar-gutter: stable`), and the chrome measures that room into `--svc-scrollbar` (0 where scrollbars overlay the page, as on phones and macOS). Parts inside a scroller end at the gutter; parts outside it end at `--svc-gutter-end`, the gutter plus that room. The top bar keeps the room on `top-bar-inner`, so the bar's own padding stays plain `var(--svc-gutter)`.

So set `--svc-gutter` once, on `:root[data-service='<id>']`, and nothing else: no `padding-inline` on `top-bar`, no `max-width` on `top-bar-inner`. A rule that pads part of the page by its own amount puts that part off the line.

Title pages inside a tab also carry the banner's action hooks. The detail page's action row is `data-svc="title-actions"`: its text buttons (Play, Resume, the episode's Play, Trailer) carry `data-svc="action"` with the first `primary` and the rest `secondary`. Its round buttons sit in `data-svc="title-icons"` (also under the player while one plays): My List, Favorite, Watched, Download, Start over and More, each `action` and `secondary`, with `data-icon-only="true"` while it shows no words (My List names itself from 40rem up). A rule on `[data-svc='action'][data-variant='primary']` reaches the title page's Play as it reaches the banner's; scope with `[data-svc='hero-actions']` or `[data-svc='title-actions']` when the two should differ. Outside a tab the same pages carry none of these.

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
| `panel-icon`, `panel-title`, `panel-description`, `panel-actions` | Their parts | |
| `action` | Each button in `panel-actions` | `data-variant` (`primary`: an empty panel's `action`, an error panel's `retry`; `secondary`: the other one). Both panels draw their second action as the same secondary button, so one look's "Exit" is one control wherever it appears. |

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

Interface type comes only from the installed `@fontsource` packages (the ones in `package.json`: Hanken Grotesk, Nunito Sans, Source Sans 3, Outfit, Albert Sans, Plus Jakarta Sans, DM Sans, Montserrat, Manrope, Figtree, Lato, Bebas Neue, plus the app's Inter and Barlow Semi Condensed). Write plain `@font-face` rules in `theme.css`, the way `src/styles/fonts.css` does: the package's own family name, `font-display: swap`, `src: url('@fontsource-variable/<family>/files/<file>.woff2')`, and the package's `unicode-range` for latin and latin-ext at least. Vite bundles the files into the look's chunk; nothing is fetched from outside.

The wordmark is the service's name set in an open-licensed typeface (SIL OFL or Apache 2.0), converted to SVG outlines, so no font loads for it. Letter-spacing, weight, case and one simple geometric accent are fine. Never trace or embed an official logo or symbol, and never use a service's own typeface. Name the typeface and its licence in a comment in `brand.tsx`.

To turn the name into outlines, with whatever tools you prefer:

1. Pick an open-licensed face. Read its licence file (`OFL.txt`, `LICENSE`) and check that it is the SIL Open Font License or Apache 2.0, and that the face is not the service's own.
2. Set the name in it at a large size (100 units is easy to work with), with the letter-spacing and case you want.
3. Convert the text to paths. A vector editor does this (in Inkscape, Path > Object to Path; in Figma, Outline stroke or Flatten), and so does a script on a font library such as opentype.js (`font.getPath(text, x, y, size).toPathData()`).
4. Keep only the `<path d="...">` data and a `viewBox` that fits it tightly, and paste them into `brand.tsx`. No font file ships for the wordmark and nothing loads at run time.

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

Capture it at both sizes with Playwright, which the repository already has for its end-to-end tests (Edge is the channel `playwright.config.ts` uses):

```
pnpm exec playwright screenshot --channel msedge --viewport-size "1280,800" --wait-for-selector "[data-svc=chrome]" http://localhost:<port>/streaming/preview/<id> desk.png
pnpm exec playwright screenshot --channel msedge --viewport-size "390,844" --wait-for-selector "[data-svc=chrome]" "http://localhost:<port>/streaming/preview/<id>?state=loading" phone.png
```

These capture the top of the gallery. The page area scrolls inside the chrome, not the document, so `--full-page` does not reach further down. For a section lower on the page, open the gallery in a browser at the size you want and scroll to it, or write a short Playwright script that calls `scrollIntoView()` on `#<section id>` before it captures (the kit's ids: `chrome-bars`, `chrome-controls`, `chrome-overlays`, `content-legibility`, `content-hero`, `content-preview`, `states-skeleton`, `states-panels`).

The `content-legibility` section draws the banner over a white picture, a mid grey one and a dark one, then the white picture again in the two banner layouts the look does not use. Over white the copy must hold 4.5:1; over mid grey no edge, corner or band of the shade may show; over dark the shade should cost nothing. Open it at 390 px wide as well: below 640 px the banners take the phone layout. Each banner sits in `[data-gallery-shade="white" | "grey" | "dark" | "white-<layout>"]` for scripts that measure it.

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

The banner, title rows, cards, preview panel, brand tiles and title grid live in `kit/content/`. Their structure is in `kit/content/content.css`, every selector wrapped in `:where()`, so any rule of yours under `:root[data-service='<id>']` wins. With your tokens and no rule of your own they already look finished; the CSS you add is for character.

### What `layout` and `motion` change

| Field | Value | Effect on the content parts |
|---|---|---|
| `layout.hero` | `billboard` | Full-bleed art, copy at the start edge, lit by the copy shade from the start corner and blended into the page at the foot, controls in a pill at the end. |
| | `spotlight` | Full-bleed art, copy centred with larger type, the copy shade centred under it and a light vignette, controls centred. No upright poster. |
| | `carousel` | Large rounded cards on a track, the neighbours peeking in at 42 % opacity; the track moves one card per turn. Controls sit under the track. |
| `layout.card` | `poster` / `landscape` | The art of ordinary rows and the grid: 2:3 at 168 px (112 on phones) or 16:9 at 296 px (216). A landscape card for a title with no backdrop draws the whole poster on a field (see Wide cards from posters below), never a crop of it. |
| `layout.continueCard` | `landscape` / `poster` | The art of the continue row. Its progress runs along the art's foot edge. |
| `layout.topRow` | `numbered` / `plain` | Pages use it to pick `NumberedRow` (ten posters beside large numerals) or an ordinary `TitleRow` for the top rated row. |
| `layout.caption` | `always` | Title and year or rating under every card. |
| | `hover` | The caption keeps its space but shows only on hover and focus (no layout shift). |
| | `none` | No caption; the title stays in the card's accessible name. Numbered cards never draw one. |
| `motion.cardHover` | `lift` | The card rises by `--svc-card-lift` with `--elevation-3`. |
| | `scale` | The card grows by `--svc-card-scale` in place, above its neighbours. |
| | `glow` | A 2 px ring in `--color-accent-mark` and a halo in `--color-glow`, with a 2 % scale. |
| | `expand` | Scales like `scale`, and after `hoverDelayMs` of rest opens the preview panel over the card. |
| `motion.hoverDelayMs` | ms, default 450 | The rest before `expand` opens its panel. |
| `motion.heroChange` | `fade` / `slide` | The banner crossfades, or the next slide slides in from the inline end while the old one moves a third of the way out. The carousel always slides its track. |
| `motion.heroDwellMs` | ms, default 8000 | Time per slide. |
| `motion.heroDrift` | boolean | A slow push-in on the active art (one sweep is `--svc-drift-ms`), paused while the banner is off screen or the window is hidden. |
| `motion.pageMs`, `motion.pageEase` | ms and curve, default 450 and `[0.4, 0, 0.2, 1]` | The arrows slide the track one page (the visible cards less one, rounded to whole cards) along this curve. A second press during a slide goes on from where the track is toward the page after; a wheel, touch, pointer press or key on the track ends the slide there and takes over. Snap scrolling is off during the slide and back on at its end, on a card start. |

Reduced motion (the OS setting, which the app mirrors as `html[data-reduced-motion='true']`) and the Banner motion setting both stop rotation and drift. Reduced motion also turns off trailers, the slide animation, hover transforms and the panel's growing animation. The shadows, rings and the panel itself stay.

### Knobs

Set these on `:root[data-service='<id>']`:

| Variable | Default | What it sets |
|---|---|---|
| `--svc-gutter` | `var(--page-gutter)` | The tab's one gutter: the top bar, the banner copy, the rows, the grid pages and the title pages all start and end on it. See One gutter above. |
| `--svc-grid-poster`, `--svc-grid-landscape` | unset: `168` and `200` (`112` and `156` on phones) | The least width of a column on See all, Search and My List, in px at 100 % scale (`184`, `184px`) or in the kit's 15 px rems (`12rem`); the UI scale applies on top. Columns stretch to fill the line from there. Set it inside a media query to change it per width; the grid reads it again when the look or the phone breakpoint changes. |
| `--svc-card-radius` | `var(--radius-md)` | Corner of card art, tiles and preview art. |
| `--svc-card-lift` | `-0.375rem` | Lift distance. |
| `--svc-card-scale` | `1.07` | Scale of `scale` and `expand`. |
| `--svc-hover-ms` | `260ms` | Card hover duration. |
| `--svc-ease` | `cubic-bezier(0.22, 1, 0.36, 1)` | Easing of hovers, panels and the copy's entrance. |
| `--svc-ease-in-out` | `cubic-bezier(0.65, 0, 0.35, 1)` | Easing of banner changes and the carousel track. |
| `--svc-hero-change-ms` | `900ms` | Crossfade or slide length. |
| `--svc-hero-height` | `clamp(24rem, 52vw, min(44rem, 82vh))` | Billboard and spotlight height. |
| `--svc-hero-card` | `min(84cqw, 76rem)` (88cqw on phones) | Carousel card width. |
| `--svc-hero-gap` | `1rem` | Gap between carousel cards. |
| `--svc-drift-ms` | `28s` | One sweep of the drift. |
| `--svc-copy-shade` | `0.78` | Strength of the banner's copy shade over the copy, 0 to 1. `0` switches the whole shade off. See The banner copy shade below. |
| `--svc-copy-shade-reach` | sideways `clamp(12rem, 28cqw, 40rem)`; upwards `clamp(8rem, 15cqw, 17rem)` (`10rem` on phones) | How far past the copy the shade fades out to nothing. Setting it sets both directions. |
| `--svc-copy-shade-reach-inline`, `--svc-copy-shade-reach-block` | unset | The sideways or the upward fade alone; each wins over `--svc-copy-shade-reach`. |
| `--svc-copy-shade-color` | `var(--color-bg)` | The shade's colour. |
| `--svc-hero-art-room` | `max(calc(var(--svc-top-bar-offset) + 16rem), 100cqw)` | Phones only: the clear room for the picture above the billboard and spotlight copy (the slide's top padding). |
| `--svc-hero-card-art-room` | `74cqw` | Phones only: the same room inside a carousel card, which grows to its copy under it. |
| `--svc-art-foot-shade` | `0.8` | Strength of the shade behind words over a card's art (`card-art-title`, `card-time-left`). |
| `--svc-art-foot-shade-color` | `var(--color-bg)` | Its colour. |
| `--svc-art-title-font`, `--svc-art-title-size`, `--svc-art-title-weight`, `--svc-art-title-lines` | `var(--font-display)`, `0.9375rem` (`0.8125rem` on phones), `700`, `2` | The title over a card's art. |
| `--svc-track-pad` | `1.25rem` | Room above and below a row for lifted or scaled cards. Raise it with a large `--svc-card-scale`. |
| `--svc-row-space` | `clamp(1.75rem, 1.25rem + 1vw, 2.5rem)` | Room after each row (its `margin-block-end`), so the next heading never sits on the caption lines. Set it to space rows more or less tightly; `gap` on `[data-svc='row']` stays the room between a row's heading and its cards. |
| `--svc-pages-width` | `min(40%, 12rem)` (`min(26%, 5.5rem)` on phones) | The most room the page marks take at the end of the heading line; the marks shrink to fit it. |
| `--svc-pages-room` | `0px` | Room the heading keeps clear for the page marks. Set it to `calc(var(--svc-pages-width) + 0.75rem)` when you show them. |

The card width and gap are set by the row from JS (`--svc-card-width`, `--svc-card-gap`, scaled with the UI scale); paging and lazy mounting use the same numbers, so change the card's look, not its width. A different `gap` on `row-track` is fine.

### Hooks

Every element carries `data-svc`. State attributes are listed with each.

Banner:

| Hook | State attributes | What it is |
|---|---|---|
| `hero` | `data-variant` (`billboard`, `spotlight`, `carousel`), `data-change` (`fade`, `slide`, `none`), `data-direction` (`next`, `previous`), `data-drift`, `data-running`, `data-trailer` (a trailer is really playing), `data-art` (the active slide's art kind), `data-room` (`short`, `tight`; see "Short windows") | The region. `--color-focus` is the text colour here. The banner writes `--svc-hero-room` on it: the px from its top to the foot of the page area (or a bottom bar over it), and `--svc-hero-controls-clear` when it lifts the copy clear of the slide controls. |
| `hero-frame` | | Holds the layout; the slide group with the live position. |
| `hero-stage` | | Billboard and spotlight: the art layers; a press opens the active slide. |
| `hero-layer` | `data-state` (`active`, `leaving`, `idle`) | One slide's art layer. |
| `hero-art` | `data-kind` (`backdrop`, `extra`, `poster`, `tint`), `data-loaded` | The art: provider backdrop, the caller's resolved backdrop, the poster as a field, or the title's tint. |
| `hero-image` | `data-kind` (`backdrop`, `poster-field`) | The picture. A poster field is drawn quarter-size and blurred. |
| `hero-poster` | | The upright poster beside a poster field (billboard only). It starts below an overlay top bar (`--svc-top-bar-offset`), so the bar never covers it. |
| `hero-trailer` | `data-shown` | The muted trailer frame over the art. `data-shown` comes only once the player reports that the video plays; until then the frame is transparent. |
| `hero-scrim` | | The look's own blend: by default the page colour rising from the foot (and a light vignette in the spotlight). It is not what keeps the copy readable; keep it to a blend. |
| `hero-shade` | `data-shape` (`pool`, `band`) | The copy shade, one per banner and one per carousel card, over the scrim and under the copy (`aria-hidden`). The banner writes its size on it (`--svc-shade-rise`, and for a pool `--svc-shade-x`, `--svc-shade-rx`, `--svc-shade-ry`, `--svc-shade-core`). Tune it with the knobs, not with rules on the hook. A look that replaces `HeroLayout` draws `<div data-svc="hero-shade" aria-hidden />` beside each `hero-scrim`. |
| `hero-slides` | | Billboard and spotlight: the copy layers, one grid cell. |
| `hero-slide` | `data-state`, `data-clone` (`start`, `end`) | One slide's copy (or, in the carousel, its card). A carousel also draws copies of the slides, two before the first card and two after the last, so a neighbour peeks in at both sides of every card and the track turns forward from the last card to the first. A copy carries `data-clone`, the `data-state` of the slide it copies (so it looks the same), `inert` and `aria-hidden`, and no ids or trailer. Copies follow the real slides in the document; the start ones are placed first with `order: -1`. To select the real active slide, add `:not([data-clone])`. |
| `hero-track`, `hero-card` | `data-clones` on the track | Carousel track and card. The banner writes `--svc-hero-index` on the track as the position along [start copies, slides, end copies]; a turn past either end slides onto a copy and then lands on the real slide with the transition switched off for that one change. Keep the track's motion a `transform` transition. |
| `hero-copy`, `hero-kicker`, `hero-title`, `hero-meta`, `hero-rating`, `hero-plot`, `hero-actions` | | The copy. `hero-copy` is `position: relative` and `isolation: isolate`; both its `::before` and `::after` are left for the look. On phones the meta keeps one line and the plot two. `hero-title` clamps to two lines with `0.2em` of padding below, taken back by a negative margin, so the last line's descenders show at tight leading; a title that would run past its clamp is cut to whole words and an ellipsis, so no third line shows in that padding, and its `aria-label` keeps the whole title. Keep the padding if you change the margin. |
| `hero-controls`, `hero-control` | `data-control` (`pause`, `previous`, `next`) | The control pill and its buttons. On touch a button's `::before` is its hit area (see "Short windows"). |
| `hero-ticks`, `hero-tick`, `hero-tick-bar`, `hero-tick-fill` | `data-current` on the tick | The slide ticks; the fill grows with the dwell (a transform set by a timer). |

Rows and cards:

| Hook | State attributes | What it is |
|---|---|---|
| `row` | `data-row` (the row id), `data-variant` (`plain`, `numbered`, `continue`, `brands`), `data-art`, `data-skeleton`, `data-look="reference"` while the reference look stands in | A row. |
| `row-header`, `row-title`, `row-count`, `row-see-all` | | The heading line. |
| `row-body` | `data-at-start`, `data-at-end`, `data-loading` | Holds the track and paging arrows; the edge fades follow the two edge flags. |
| `row-track` | `data-variant`, `data-pending` | The scroller (`data-svc-nav` marks it for the arrow keys between rows). A row whose cards are not drawn yet (it is not near the view, or its titles are loading) has a pending track of placeholder cards, also marked `data-svc-nav`. |
| `row-pending` | | In a pending track, the first placeholder card as the row's stand-in for keyboard focus: one Tab stop (`role="group"`, named by the row's heading, `aria-busy`), and the item the arrows land on. Focus on it draws the row's cards and moves to the card nearest the column it came from, at once when the titles are there and as soon as they arrive otherwise, unless focus has moved on. Its ring is the focus token on the placeholder's corners. |
| `row-item` | `data-placeholder` | One slot; a placeholder holds the place of a card not mounted yet. |
| `row-page` with `data-dir` | `data-dir` (`previous`, `next`) | Paging arrows, shown only for a fine pointer that hovers. The page marks below share the hook name, so select the arrows as `[data-svc='row-page'][data-dir]`. |
| `row-pages` | `data-count` | The page marks, in the header area, drawn when the track holds more than one page. Decorative (`aria-hidden`, no tab stop). Hidden by the kit (`display: none`); show them with `display: flex`, and set `--svc-pages-room` so the heading leaves them room. |
| `row-page` inside `row-pages` | `data-current="true"` on the page in view | One mark per page. It updates at most once a frame while scrolling, on resize, and when a page slide ends. |
| `row-empty` | | Where the caller's empty state sits. |
| `rank`, `rank-numeral` | `data-digits` on the numeral | A numbered slot and its numeral (`--font-numeric`, else `--font-display`). |
| `card` | `data-art`, `data-hover`, `data-caption`, `data-current`, `data-open`, `data-watched`, `data-locked`, `data-rank` | The card. `data-current` marks the row's Tab stop (or the grid's cursor); `data-open` marks an open preview. |
| `card-link` | | The focusable root (a link, a button, or a plain element inside the grid). In a row of expanding cards it says Space opens a panel: `aria-haspopup="dialog"`, `aria-keyshortcuts="Space"`, `aria-expanded`, and `aria-controls` while the panel is open. |
| `card-frame` | | Everything over the art; hover transforms apply to it. |
| `card-art` | `data-art`, `data-art-src` (`backdrop`, `poster`; absent with no art), `data-failed` | The picture (an `@/ui` Poster with the class `svc-poster`, or the wide poster fallback below). `data-failed` marks a fallback whose poster did not load; it then shows the kit's tile. `position: relative`. |
| `card-art-name` | | The title over the kit's tile when a card's picture is missing or failed (the tile is `[data-poster-fallback]` inside `card-art`), on cards whose caption is not always on; the tile's initials give way to it. Its words come from its `data-title` through `::before { content: attr(data-title) }` (so the card's text holds the title once), clamped to `--svc-art-name-lines` (4); restyle the `::before` for type. Type knobs: `--svc-art-name-font`, `--svc-art-name-size`, `--svc-art-name-weight`, falling back to the `--svc-art-title-*` ones. A wide card drawn from a backdrop has none: its `card-art-title` shows instead when its art fails, in every look. `aria-hidden`. |
| `card-fallback` | | A landscape card with only a poster: a 16:9 box (class `svc-poster`) on the title's tint. |
| `card-fallback-field` | `data-state="loaded"` | The poster blurred into the box's background, shown once the poster has loaded. |
| `card-fallback-poster` | | The whole poster standing at the inline end; its `<img>` has `data-state` (`loading`, `loaded`). |
| `card-fallback-title` | | The title set in the room beside the poster (`aria-hidden`: the card's name already says it). Not shown on a card whose caption is always on (`data-caption="always"`): the caption names it, and the poster stands centred on its field instead. |
| `card-art-foot` | | Words over the foot of the art, with the shade behind them. While both parts below are hidden it has no height and draws nothing. `aria-hidden`: the card's name already says both. |
| `card-art-title` | | The title over a wide card's backdrop. A poster card draws none, and neither does a wide card drawn from its poster, which has `card-fallback-title`. Hidden by the kit; show it with `display: block`. Its text sits in `card-art-title-text`, which clamps to `--svc-art-title-lines`. |
| `card-time-left` | | A continue card's time left (`38 min left`) over the art, at the inline end above the progress bar, for any art. On a wide card drawn from a poster it and its shade keep to the poster's column, clear of `card-fallback-title`. Hidden by the kit; show it with `display: block`. |
| `card-sheen` | | An empty layer over the art for a look's shine or tint on hover. |
| `card-badges`, `card-badge`, `card-lock` | | Badges and the lock, top start. |
| `card-marks`, `card-mark` | `data-mark` (`watched`, `my-list`) | Marks, top end. |
| `card-progress`, `card-progress-fill` | | Progress; the fill is scaled on X. |
| `card-caption`, `card-title`, `card-meta`, `card-rating` | | The caption. |
| `card-action` | | The caller's control beside the card (My List). |
| `card-placeholder`, `card-skeleton` | | A card not mounted yet; a loading card. |

Preview panel, brand tiles, grid and skeletons:

| Hook | State attributes | What it is |
|---|---|---|
| `preview-layer` | `data-placement` (`below`, `above`) | The layer under `<body>` an open panel sits in. |
| `preview` | `data-pinned`, `data-skeleton` | The panel. It grows from the card using `--svc-preview-origin-x`, `--svc-preview-origin-y` and `--svc-preview-from`. It lives at the end of `<body>`, so Tab past its last action or Shift+Tab before its first closes it and gives focus back to the card, and focus that falls to the page closes it too. |
| `preview-art`, `preview-body`, `preview-actions`, `preview-title`, `preview-meta`, `preview-rating`, `preview-plot` | | Its parts. For a title with only a poster, `preview-art` holds the wide card's whole-poster treatment (`card-art` with `data-art-src="poster"`, `card-fallback` and its parts) rather than a crop: one image request, and the initials tile when the poster fails. Restyling the `card-fallback-*` hooks restyles both. |
| `action` | `data-variant` (`primary`, `secondary`), `data-icon-only` | Every action button in `hero-actions` and `preview-actions`. Select buttons by this hook, never by the `@/ui` Button's utility classes. The variant is the caller's `data-variant` when it gives one, else the Button's own `variant`, else the place: the first action is primary, the rest secondary. A button that already has another `data-svc` keeps it and only gains the variant. An action that shows only an icon (the round My List button, the preview's More info) also carries `data-icon-only="true"`: keep it square or round with a fixed size and no text padding, as `[data-svc='action'][data-icon-only]`, so a look that styles banner buttons as text buttons does not draw it as an empty box. The pages build the banner and preview actions as Play or Episodes (primary), More info and My List (both secondary). Brand tiles have no action buttons. |
| `brand` | `data-facet`, `data-current`, `data-skeleton` | A brand slot. |
| `brand-tile`, `brand-art`, `brand-name`, `brand-count` | `data-facet` on the tile | The tile and its parts. |
| `grid`, `grid-error`, `grid-skeleton` | `data-art`, `data-caption` on the grid | The title grid, a page that failed, the grid loading. |
| `skeleton-block`, `skeleton-line` | `data-shape` (`art`, `wide`, `fill`, `button`, `brand`, `numeral`), `data-width` (`title`, `meta`, `heading`, `kicker`, `hero-title`, `plot`, `plot-short`) | Placeholder shapes, the app's shimmer on them. |

### The banner copy shade

Banner copy sits over artwork the look does not choose, and a provider's backdrop is often bright exactly where the copy goes. The kit lights the picture for it the way the services do: from the banner's own edges, never with a box behind the text. One layer, `hero-shade`, is the page colour over the whole banner (or carousel card), seen through one plain gradient that the banner sizes from where the copy actually is:

- `pool`, when the copy sits at a side or in the middle: ellipses around a point on the foot, the start corner for copy at the start edge (the end corner in right to left) or the foot under centred copy. The full-strength core is the smallest ellipse of the fades' proportions that holds the copy, and inside it the shade deepens towards the corner. Past the core it eases to nothing over `--svc-copy-shade-reach-inline` sideways and `--svc-copy-shade-reach-block` upwards, on a smootherstep curve. The contours are curves, so there is no edge, corner or straight run to point at, and a short title lights less of the picture than a long one.
- `band`, when the copy spans the banner (phones): the same light rising flat from the foot, at full strength up to the copy's top, then a long fade (`10rem` by default), so the picture above it stays untouched.

The banner measures the copy by its layout box (its entrance animation does not move the shade) when the slide turns, the banner resizes or the fonts arrive. The layer is the banner's own size and every gradient reaches nothing inside it, so it never overflows and has no edge that can land on a fractional pixel. The banner section and its frame clip anything that passes their sides, so no script can scroll the banner either way. The loading banner has no shade.

The knobs:

- `--svc-copy-shade`: the strength over the copy, `0.78` by default. At that strength the reference look's banner copy holds 4.5:1 over a plain white picture on every line with no other scrim. Every stop of the gradient scales with it, so `0` switches the whole shade off. Raise it when your copy colours need more: 4.5:1 over white needs `0.79` for muted text as dim as `#b3b3b3` on a near-black page, and more for a saturated accent kicker (Prime Video and Viaplay set `0.82`). Work it out from your tokens, or measure it in the gallery.
- `--svc-copy-shade-reach`: how far past the copy the light fades out, both ways. Longer reads softer and shades more of the picture; shorter keeps more picture clear and draws a tighter pool. `--svc-copy-shade-reach-inline` and `--svc-copy-shade-reach-block` set one direction each.
- `--svc-copy-shade-color`: the colour, the page colour by default.

Since the shade carries the copy, a look's own `hero-scrim` should only blend the banner into the page at the foot. A start-edge scrim doubles the shade and darkens the picture for nothing, and a scrim over the whole phone banner undoes the clear room.

#### Phones

A phone's banner is a picture first. The copy sits at the foot under a clear room for the art, `--svc-hero-art-room` (`--svc-hero-card-art-room` inside a carousel card, which grows to its copy instead of a fixed height), and the kit tightens it so it never climbs into that room: the meta keeps one line and the plot two. The shade is a band from the foot that ends above the copy with its long fade. With the defaults, at 390 x 844 every look keeps at least 35 % of a white picture untouched with every line of the copy at 4.5:1 or better. A look with taller copy (a large two-line title, stacked actions) raises its room rather than shortening the fade.

#### Short windows

A phone held sideways or a high zoom leaves little height under the bars. The banner measures that room (`--svc-hero-room`, from its top to the foot of the page area or the top of a bottom bar over it) and is never taller than it: the billboard and spotlight height is `min(--svc-hero-height, --svc-hero-room)`, so a look's `rem` floor no longer pushes the actions below the fold. When its actions or slide controls would still reach past the room, it marks `data-room="short"`, or `"tight"` under `20rem`, and draws a compact copy: the plot goes, the spacing tightens to the bar's offset above and room for the controls below (the controls themselves are kept clear, see below), and a carousel card takes the room beside its controls. In a tight room the kicker and meta go too, the title keeps one line and only the primary action stays (the title page, a press on the art away, has the rest). Art that runs on under a bottom bar is no reason to go compact: only the foot of the lowest action or control counts, so a phone a few pixels shorter than the banner keeps the full banner and its plot. It leaves compact mode once the room holds what it needed before. These rules are deliberately heavier than `:where()`, so they apply over a look's spacing for tall banners; a look that wants its own compact banner writes rules that name `[data-room]` with more weight. A look that pulls the first row up over the banner should not do so under `[data-room]`, where the compact copy reaches the banner's foot.

The slide controls never lie over the actions, full or compact. The banner reads where its `hero-controls` really are, with each control's touch hit area (below), and when a control in the actions' column sits under them it lifts the copy by `--svc-hero-controls-clear` (written on `hero`, applied as the copy's `margin-block-end`) until 8px separate them, up to `6rem`. Controls beside the actions or above them need nothing. So a look sizes and places its controls as it likes and sets no allowance for them; it keeps them pinned to the banner's foot, not to the copy, or the lift cannot open a gap. A look's phone room for the picture can give way in a phone a little shorter than its banner, as Apple TV+ and Disney+ do with `min()` or `clamp()` against `--svc-hero-room`, so the full banner fits before the compact one is needed.

On touch (`pointer: coarse`) the pause and step buttons, the slide ticks and a row's See all take presses over at least `calc(44rem / 15)`, the top bar's floor, through a clear `::before` centred on each; ticks grow only in height, so they never cover one another. Nothing drawn changes. A look that uses `::before` on these hooks takes over that hit area and should keep the floor.

### Words over a card's art

A look without captions (`caption: 'none'`) shows a card's name nowhere on screen, and a provider's backdrop rarely carries the title. Each card can draw two things over the foot of its art, both hidden by the kit and shown with one rule:

```css
:root[data-service='<id>'] [data-svc='card-art-title'],
:root[data-service='<id>'] [data-svc='card-time-left'] {
  display: block;
}
```

- `card-art-title`: the title over a wide card's backdrop, one or two lines (`--svc-art-title-lines`), in display type.
- `card-time-left`: a continue card's time left, at the inline end, for any art.

On a wide card drawn from a poster the title already stands beside the poster, so the foot (the time left and its shade) keeps to the poster's column and never dims that title.

They sit in `card-art-foot`, whose shade rises from the art's lower edge in the look's page colour and is as tall as what shows: 4.5:1 over a white picture at the default `--svc-art-foot-shade` of `0.8` (7.2:1 or better on every line in the reference look, Netflix and Hulu, measured). The words stay above the progress bar (the foot pads more when the card has one) and the foot never rises past the top `2rem` of the art, so it stays clear of the badges and marks. Both are `aria-hidden`; the card's accessible name already holds the title and the time left.

### Wide cards from posters

Most titles in a real library have no backdrop (no movie has one, and about half the series lack one), so a landscape card, and every look's Continue watching row, usually has only a 2:3 poster. The kit no longer crops the poster's middle band. It draws the whole poster standing at the inline end, a soft field behind it made from the same picture (one image request: the field takes the poster's URL from the cache once it has loaded, blurred with `QUARTER_BLUR`), and the title in display type in the room beside it. Every layer is placed absolutely in a 16:9 box, so nothing moves when the picture arrives; before it does the box shows the title's tint, and when the poster fails it is the kit's initials tile. A title with a backdrop draws as it always did.

In a look whose caption is always on, the caption under the card already names the title, so the art does not set it a second time: `card-fallback-title` is hidden, the poster stands centred on its field, and the field takes an even, quiet dim in place of the shade that was there for the words.

Restyle it from CSS with the hooks above, or set these on `:root[data-service='<id>']` (or any ancestor):

| Variable | Default | What it sets |
|---|---|---|
| `--svc-fallback-field-opacity` | `0.9` | How strongly the blurred picture shows over the tint. `0` leaves the tint alone. |
| `--svc-fallback-scrim` | a shade from the start edge and the foot | The layer over the field that keeps the title readable. A background value, gradients welcome. It is one value for both reading directions: the kit mirrors only its own default for right to left, so a side gradient you set here stays on the same physical side in Arabic. Keep it symmetric, or set it again under `[dir='rtl']`. |
| `--svc-fallback-inset` | `0px` | Room around the standing poster. `0` sets it flush with the card's edges. |
| `--svc-fallback-poster-radius` | `0` | The standing poster's corners. |
| `--svc-fallback-poster-shadow` | `0 0 1.25rem 0.25rem rgb(0 0 0 / 0.45)` | The shadow that lifts the poster off the field. |
| `--svc-fallback-title-font` | `var(--font-display)` | The title's face. |
| `--svc-fallback-title-size` | `clamp(0.8125rem, 7.2cqw, 1.5rem)` | The title's size, in units of the card's width. |
| `--svc-fallback-title-weight` | `700` | The title's weight. |
| `--svc-fallback-title-color` | `var(--color-on-glass)` | The title's colour. Keep 4.5:1 against the scrimmed field. |
| `--svc-fallback-title-lines` | `3` | Lines before the title is cut. |

A look that drew its own wide card for poster-only titles (an override of `TitleCard`) can drop that override and restyle these parts instead.

### Override points

A look may replace five content components through `theme.components`. The kit's containers keep the behaviour and hand the replacement exactly these props. Types are in `kit/content/types.ts`.

`HeroLayout: ComponentType<HeroLayoutProps>` draws the banner's slides.

- `variant`, `active` (index), `direction` (`1` or `-1`), `change` (`'fade' | 'slide' | 'none'`), `drift` (boolean).
- `slides`: one `HeroSlideRender` per slide: `view` (the `HeroSlideView`: title, art URLs, kicker, meta, badges, plot, `actions`), `index`, `state` (`'active' | 'leaving' | 'idle'`), `art` (the art layer with fallbacks and the trailer, or null until due), `copy` (the kit's copy block, which you may use or replace), `titleId` (put it on your title element) and, in the carousel, `clone` (`art` without a trailer and `copy` without ids, for copies of the slide a looping layout draws; make such copies `inert` and `aria-hidden`).
- `controls`: the control pill. Place it anywhere.
- `onOpen(index)`, `onSelect(index)`: open a slide; move to it.
- Keep a non-active slide hidden from assistive tech (`aria-hidden`) and out of the Tab order.

`RowHeader: ComponentType<RowHeaderProps>` draws a row's heading: `id` (put it on the heading element; the row is labelled by it), `title`, `count?`, `seeAll?: { label, href?, onClick? }`, `level?` (2 or 3).

`TitleCard: ComponentType<TitleCardProps>` draws one card.

- `view` (`TitleView`), `art`, `caption`, `hover`, `labels` (the words for marks and the rating), `href?`, `interactive?`, `width` (the image width hint in CSS px), `rank?`, `timeLeft?`, `action?`, `current`, `open`, `rootProps`.
- Spread `rootProps` onto the focusable element (a link to `href`, else a button). It carries the ref, `tabIndex`, `aria-label`, `data-grid-index` and the handlers for hover intent, prefetch and the preview's keyboard path.
- Keep `action` outside that element: a button inside a link is invalid.
- With `interactive: false` (the grid, whose cell is the control), render a plain element and put `rootProps['aria-label']` in visually hidden text rather than an attribute.

`PreviewPanel: ComponentType<PreviewPanelProps>` draws the expanded card: `view`, `labels`, `actions?`, `id` (the card points at it with `aria-controls`), `label` (the dialog's name), `pinned?`, `href?`, `style?` (fixed position and the grow origin) and `rootProps?` (ref, pointer handlers, Escape). Spread `style` and `rootProps` onto the root.

`BrandTile: ComponentType<BrandTileProps>` draws one brand tile: `view` (`facet`, `name`, `count?`, `artUrl?`, `artSourceId?`), `href?`, `current`, `rootProps`. Spread `rootProps` onto the link or button.

### Using the parts from a page

Import from `@/features/streaming/kit/content`. Every part reads the look from `useServiceTheme()`, so render them inside `ServiceThemeProvider` (the frame does). Every word arrives as ready text; build it with the page's `t()`.

View models:

- `titleView(entry: ServiceTitle, extras?)` gives a `TitleView`. `extras` takes `progress`, `watched`, `onMyList`, `locked`, `badges` and `meta`.
- `continueView(position: PlaybackPosition, extras?)` builds a continue card from its snapshot. Use `positionFraction` and `secondsLeft` for its progress and time left.
- `viewMyListTarget(view)` gives the `{ itemRef, snapshot }` My List takes.

`HeroBanner`:

- `slides: HeroSlideView[]`: titles plus `extraBackdropUrl?` (a TMDB backdrop you resolved), `trailerKey?`, `kicker?` and `actions?` (your Play, More info and My List buttons).
- `labels: HeroLabels`: `region`, `roleDescription`, `slide`, `slidePosition(i, n)`, `previous`, `next`, `pause`, `play`, `ticks`, `trailer(title)` and an optional `rating`.
- `motion?` (`settings.streaming.heroMotion`, default true) and `trailers?` (`settings.streaming.trailerBanners` and TMDB on; default false).
- `hrefFor?(slide)`, `onOpen?(slide, index)`, `variant?`, `dwellMs?`.
- `onActiveChange?(index)`: the slide on show changed (called once for the first slide too). Use it for work that follows the slide, such as the pages' TMDB lookups for the slide on show and the next; never read `data-state` from the DOM for it, since a look's `HeroLayout` may drop that mark.

The trailer plays only from `www.youtube-nocookie.com`, after 2.5 s on the slide, and for 30 s at most. The frame asks the player for its state by message (`enablejsapi=1`, with the page's own origin) and shows only once the player reports that the video plays; only then does the rotation hold. A frame that loads an error page instead (offline, a DNS filter, a blocked host) stays transparent while the rotation goes on, and a player that has not started after 10 s, or reports an error (the owner keeps the video off other sites), is removed: that slide keeps its art and does not try again while the banner is on screen.

`TitleRow`, and `NumberedRow` (the first ten) take `TitleRowProps`:

- `id`, `title`, `count?`, `seeAll?`.
- `titles` (undefined while loading), `loading?`, `empty?` (a node; without it an empty row renders nothing).
- `labels: TitleRowLabels`: `previous`, `next`, plus the card words `watched`, `onMyList`, `locked`, `progress(f)`, `rating(v)` and `ratingLabel(v)`.
- `hrefFor?`, `onOpen?(view, index)`, `previewActions?(view)`, `cardAction?(view)`.
- `myList?(view)`: enables the S key while the row holds focus.
- `prefetch?(view)`: a `PrefetchTarget` to warm the title page.
- `art?`, `eager?` (mount at once, for a row at the top of the page), `level?`.

Keep the callbacks stable with `useCallback`. `ContinueRow` takes the same props without `art`, plus `timeLeft?(view)`.

`BrandTiles`: `title`, `tiles: BrandTileView[]`, `labels: { previous, next }`, `hrefFor?`, `onOpen?`, `seeAll?`, `level?`. It renders nothing without tiles.

`TitleGrid`:

- `total` and `pageSize`.
- `usePage(pageIndex, fetchNow)`: a hook returning `{ titles, error? }` for one page. Wrap `useServiceTitlesPage(args, pageIndex, pageSize, fetchNow)` and map its items with `titleView`. Keep its identity stable.
- `labels`: the card words, plus `grid` (the listbox's name), `pageError?` and `myListShortcut?`.
- `art?`, `hrefFor?`, `onOpen?(view, index)` (remember the index there), `previewActions?`, `myList?`, `prefetch?`.
- `initialIndex?` (the remembered cursor), `resetKey?` (a new sort or filter), `queryKey?` (drops the open pages for a new query), `className?`, `testId?`.

The grid is its own scroller, so give it a parent with a height. It pads nothing of its own: the page around it pads by the gutter, so its first column starts under the page's heading. Its columns are at least the art's grid width (`--svc-grid-poster` or `--svc-grid-landscape`, else 168 px posters and 200 px wide cards, 112 and 156 on phones) and stretch to fill the line, so wide cards come five or six to a line at 1280 px and two on a phone; every card fills its cell from the start edge. `TitleGridSkeleton` draws the same columns, gap, top room and row height, so no card moves when the first page arrives.

Skeletons, at the size of the real part:

- `HeroSkeleton({ variant? })`
- `RowSkeleton({ art?, variant?, header? })`. The numbered variant draws a numeral shape (`skeleton-block` with `data-shape="numeral"`) beside each poster placeholder, so the row keeps its height in every look.
- `CardSkeleton({ art, caption, width? })`
- `PreviewPanelSkeleton()`
- `BrandTilesSkeleton({ count? })`
- `TitleGridSkeleton({ art?, count? })`

Keyboard on a page built from these parts:

- In a row: arrows, Home and End move along it.
- Up and down move between rows (brand tiles included) to the card nearest on screen. Up from the first row goes to the banner's actions, and down from there comes back.
- Enter opens a card. S toggles My List when you passed `myList`.
- Space opens an expanding card's preview; Escape closes it.
- On the banner's ticks: arrows, Home and End.

<!-- B3-content: content section ends. -->

## The entrance and the loading states

### When the entrance plays

The frame's host (`frame/IdentHost.tsx`) plays a look's `Ident` once per service per session, with the Streaming setting on and motion allowed. It never plays for the reference look, so a look that failed to load opens straight onto its page.

It starts only when the look is on screen:

1. The look's module and stylesheet have loaded.
2. The frame has painted with them, and two frames in a row came on time. On a busy machine this waits out the stall while the page underneath renders.
3. The fonts the page asked for have loaded.

The host stops waiting after 1500 ms while the window shows. It keeps waiting while the window is hidden, so the entrance never plays to no one. While it waits, a cover in the look's `--color-bg` holds the window, so neither the page nor a half-styled frame shows before the animation.

The 1200 ms limit and the "played this session" mark both count from the animation's first frame, not from the moment the look arrived. A look that took 2.5 s to load still plays in full.

A key or pointer press ends the entrance at once, under the cover too, and does nothing else. Escape ends the entrance without leaving the tab, and a digit or an arrow ends it without switching tabs. The next press acts as usual. A press under the cover marks nothing, so the next visit plays the entrance.

For your `Ident`:

- The host mounts it when it starts, inside a full-window layer (`[data-streaming-ident='<id>']`, `data-stage='playing'`). Position your parts against that layer, `position: absolute; inset: 0`.
- Start your own timer in an effect, or end on `animationend`, and call `onDone` before 1200 ms.
- Keep every keyframe under the reduced-motion guard.

### The gallery's player

The gallery's "Entrance animation" section plays the entrance on demand in a stage shaped like the window. It goes through the same layer, the same wait and the same limit as the frame. After each play it says whether the look ended the animation itself, and after how many milliseconds, or whether the limit cut it off. A look should never reach the limit. The stage is smaller than the window, so parts sized in `vw` or `vh` draw larger there than they will in the tab. When the look has no entrance, or motion is reduced, the section says so in place of the player.

### Loading states

- The frame's own skeleton (`frame/FrameSkeleton.tsx`) shows while a look loads for the first time. It uses fixed greys on black, because the look's CSS is what is still on its way. Its first row takes the look's `continueCard` shape, its second the look's `card` shape, at the kit's row card widths, with the kit's row rhythm: the heading line, the heading gap, the caption room when the look has captions, and `--svc-row-space` after each row. Its banner is the kit's height and runs under the bar. A look loaded before on this device left its shapes, caption mode, `--svc-gutter` and `--svc-hero-height` behind, so a reload draws them, on the look's lines, before the look's chunk is back. A look never seen draws captioned posters on the app's page gutter.
- `PageSkeleton` and the content skeletons draw in the look's `--color-skeleton`, with a shine where motion is allowed. Restyle them under `[data-svc='skeleton-block']` and its `data-shape`.
- A block with `data-shape='fill'` (the banner's art) is absolutely positioned to fill its frame. The states stylesheet leaves it out of its own `position: relative`, so it fills whichever stylesheet loads last. A look that positions skeleton blocks should leave `fill` out the same way: `[data-svc='skeleton-block']:not([data-shape='fill'])`.
- Every button in an empty or error panel carries `data-svc='action'` with `data-variant='primary'` (an empty panel's `action`, an error panel's `retry`) or `'secondary'`. They replaced the old `panel-action` and `panel-action-secondary` names. Select the buttons as `[data-svc='panel-actions'] [data-svc='action']`.
