# Guide reminders and scheduled recordings

- After changing the recorder's mpv arguments (notably `--vd-lavc-skipframe=all`), check real recordings with `ffprobe` on the PC: streams present, duration right, no decode errors at the start.
- Call `rules::materialise` only with the scheduler's tick lock held, so a tick in progress cannot add the same airing.
- Every code `recording::error_code` returns needs a `RecordingErrorCode` member in `src/api/types.ts` and a `library:recError<Code>` string; without the string the UI shows the core's English note. `reconnecting` needs no string because the UI shows `scheduledReconnecting` for it. `serverHttpOnly` has neither yet.
