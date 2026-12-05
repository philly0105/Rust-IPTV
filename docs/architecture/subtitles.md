# Subtitles

## Overlay

- Edge and WebView2 (the desktop app's runtime) paint native cues in the Windows caption theme through a browser `video::cue` rule marked `!important`, which beats any page CSS, so only cue position can be styled there. That is why the built-in player draws every subtitle track in its own overlay.
- Chrome and Playwright's Chromium do not mark that rule `!important`, so a test of `::cue` styles passes there and proves nothing. Check the computed style of the overlay's drawn cue instead.
- The overlay sets each track it draws to `hidden`, which hls.js and shaka read as subtitles off (hls.js turns `subtitleDisplay` false). Both engines therefore keep their own `textOn` as the on/off state.
- shaka also sets `streaming.alwaysStreamText` so cues keep arriving while its track is hidden, and turns Off with `hideDrawnTracks(el)`, because shaka's Off only hides the track.

## Menus

- VideoContextMenu's subtitle style view is a dialog labelled "Subtitle style", not a menu, because a menu may hold only menu items.

## Lazy loading

- Eagerly loaded player code reaches `SubtitleMenu.tsx` (menu and style view), `subtitles/load.ts` (file loader) and `subtitles/inline.ts` (overlay) only through `lazyPart` or `import()`, never a static import.
