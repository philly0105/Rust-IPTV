# VOD browsing: year filter and watched

## Core

- Keep the Hide watched filter's `i.rowid NOT IN (...)` subquery non-correlated. SQLite then builds the set once per statement, and a filtered `count(*)` stays an index-only scan of `items`.

## UI

- The few-titles rule (`FEW_TITLES` in `CategoryGridPage.tsx`) counts the category's stored `itemCount`, not the filtered total, so narrowing filters never hide the decade chips or the search field.
- Keep the Movies landing and the detail pages on synchronous `useQuery` readers, not transition reads. Under `TransitionReads` the landing got slower, because React renders pending transitions together and the first rail waited for the others; the detail pages showed no clear gain on a cold open.
