/**
 * The bridge between TV mode and the Fire TV / Android TV app.
 *
 * The app opens `/tv` in a full-screen WebView and adds `window.TsrustNative`. TV mode hands it a
 * stream to play in the native player (Media3 ExoPlayer), which decodes in hardware and passes
 * Dolby audio through, and the app calls back into `window.tsrustTv` for the remote keys it keeps
 * while the player covers the page: Up/Down zap, Back closes the player or steps back.
 *
 * In a browser there is no `TsrustNative`, and TV mode plays in the web player instead.
 */

import type { PlayerKind } from '@/api/types';

/** What the native player is asked to play. Every URL is absolute and on the app's own server. */
export interface NativePlayRequest {
  /** The stream through `/api/proxy`. */
  url: string;
  kind: PlayerKind;
  title: string;
  /** The programme on now, if the guide knows it. */
  subtitle?: string;
  channelNumber?: number;
}

/** `window.TsrustNative`, added by the app with `addJavascriptInterface` (strings only). */
export interface TsrustNative {
  play(requestJson: string): void;
  stop(): void;
  /** The app's version name, for the About line and future feature checks. */
  version(): string;
}

/** What the player reports back through {@link TvPageApi.onPlayer}. */
export interface NativePlayerEvent {
  state: 'buffering' | 'playing' | 'ended' | 'error' | 'closed';
  /** For `error`: the player's own message, for the notice's details. */
  message?: string;
}

/** `window.tsrustTv`: what the app calls while TV mode is open. */
export interface TvPageApi {
  /** Next (`1`) or previous (`-1`) channel in the list the playing channel came from. */
  zap(step: number): void;
  /** Back with the player closed: true when TV mode used it, false to let the app close. */
  back(): boolean;
  onPlayer(event: NativePlayerEvent): void;
}

declare global {
  interface Window {
    TsrustNative?: TsrustNative;
    tsrustTv?: TvPageApi;
  }
}

/** The app's bridge, or null in a browser. */
export function nativeBridge(): TsrustNative | null {
  const n = typeof window === 'undefined' ? undefined : window.TsrustNative;
  return n && typeof n.play === 'function' ? n : null;
}

/** Sends a play request to the app. */
export function nativePlay(bridge: TsrustNative, request: NativePlayRequest): void {
  bridge.play(JSON.stringify(request));
}

/** Registers TV mode's callbacks for the app. Returns the unregister function. */
export function registerTvPageApi(api: TvPageApi): () => void {
  window.tsrustTv = api;
  return () => {
    if (window.tsrustTv === api) delete window.tsrustTv;
  };
}
