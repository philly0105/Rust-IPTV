# UI shell, design system, and dashboard

## Design system

- Selection is the neutral `bg-selected` fill plus the tuning tick, never an accent wash.
- Every artwork fallback (poster tile, channel and source monograms, glows, washes) takes its colour from `src/ui/tint.ts`, so a title or channel has the same colour on every page.
- Primitives and the shell use logical direction utilities (`start-*`/`end-*`, `ps-*`/`pe-*`, `border-s`/`border-e`, `text-start`) and `rtl:` variants for transforms and gradients, never physical left/right ones, so they mirror in RTL.

## Shell

- With Library's More row folded, the rail's rows fit a 768 px tall window with the sources in view.
- On a cold start, cmdk stays out of the entry chunk and Home's chunks.
- The shell imports `OnboardingHost` from `@/features/onboarding/host`, never the `@/features/onboarding` barrel, so the release notes and their icons stay out of the shell chunk.

## Routes

- Every literal `Link` `to` and `navigate()` target in `src/` resolves to a route in the route table, not the not-found page.

## Dashboard

- Home's card components (cards, rails, hero, `DashboardBody`) get `navigate` from `useStableNavigate`, not React Router's `useNavigate`. `useNavigate` reads a route context rebuilt on every router state change, so with it every card re-rendered when a click started loading the next page.
- Do not wrap Home in `TransitionReads`. It cut a cold Home's blocking time, but the rails below the window's foot came 0.7 s later and main-thread time rose 26 %.
- In English, build no `Intl.NumberFormat` on Home's first screen: the first one of a page load costs about 40 ms at a 4x CPU slowdown. Write counts with `{{count, number}}`, which English serves through `englishInteger`, and ratings with `formatTenths`.

## i18n

- `Intl` formatters for UI text take their locale from `intlLocale` (`src/lib/intl.ts`), not `undefined` or the OS locale, so formats follow the app language and a tag the runtime has no data for falls back to a related language.
