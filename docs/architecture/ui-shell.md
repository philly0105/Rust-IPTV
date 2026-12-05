# UI shell, design system, and dashboard

## Design system

- Every artwork fallback (poster tile, channel and source monograms, glows, washes) takes its colour from `src/ui/tint.ts`, so a title or channel has the same colour on every page.
- Primitives and the shell give directional transforms and gradients an `rtl:` variant so they mirror in RTL.

## Shell

- With Library's More row folded, the rail's rows fit a 768 px tall window with the sources in view.

## Routes

- Every literal `Link` `to` and `navigate()` target in `src/` resolves to a route in the route table, not the not-found page.

## Dashboard

- Do not wrap Home in `TransitionReads`. It cut a cold Home's blocking time, but the rails below the window's foot came 0.7 s later and main-thread time rose 26 %.
- In English, build no `Intl.NumberFormat` on Home's first screen: the first one of a page load costs about 40 ms at a 4x CPU slowdown. Write counts with `{{count, number}}`, which English serves through `englishInteger`, and ratings with `formatTenths`.
