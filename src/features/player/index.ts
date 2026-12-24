/** Public surface of the player feature. */
export {
  usePlayerStore,
  playItem,
  playSource,
  playOnceResolved,
  keepInStrip,
  restorePlayback,
  isBroughtBack,
  type PlayerMode,
  type PlayerState,
  type PlayerActions,
  type PlayItemArgs,
  type UnresolvedSource,
  type ZapContext,
} from './store';
export { useChannelZap } from './useChannelZap';
export { preloadEngines } from './enginePreload';
// The dock loads behind import(): the surfaces and the controls come with it, and a page that only
// draws the stage or starts something must not wait for them before its first render.
export { PlayerDock } from './components/lazyParts';
export { PlayerStage, type PlayerStageProps } from './components/PlayerStage';
export { ExternalPlaybackFooter } from './components/ExternalPlaybackFooter';
export { stopExternalPlayback } from './external';
export { leaveFullWindow } from './windowHistory';
