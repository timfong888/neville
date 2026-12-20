// The one background music player (#184). Framework-free; the platform's engine is passed in.
//
// State machine: off → loading → playing ↔ paused → fadingOut → off
// The music belongs to the listening session, not the voice playlist.  Nothing the native
// playlist reports can pause or resume the music; only explicit start/pause/resume/stop calls do.
import type { MusicChoice } from "@/lib/music";

/** What should be playing: a track, at the level it sits under the voice. */
export type Track = { id: Exclude<MusicChoice, "none">; src: string | number; volume: number };
/** One loaded player. `remove` stops and unloads it; nothing is called after it. */
export type MusicHandle = {
  play(): void;
  pause(): void;
  setVolume(v: number): void;
  remove(): void;
  /** Fade volume to 0 over `durationSec` s, then remove. `done` fires once the engine removes the handle. */
  fade?(durationSec: number, done?: () => void): void;
  /** Fade volume to 0 over `fadeSec` s, then pause (keeping the player alive). */
  fadePause?(fadeSec: number): void;
  /** Set volume to 0, play, then fade volume to `targetVolume` over `fadeSec` s. */
  fadeResume?(targetVolume: number, fadeSec: number): void;
};
/** Loops the track. May finish late, or fail. */
export type MusicEngine = { load(src: string | number, volume: number): Promise<MusicHandle> };
/** What is really there: the track that is loading or loaded ("none" if none), and whether the music is active. */
export type MusicView = { choice: MusicChoice; active: boolean };

/** The subset of `makeMusicPlayer`'s return used by session owners (nowPlaying, playback).
 *  `start()` returns a session token (> 0 when this caller started a new session, 0 when already active).
 *  `stop(fadeSec, ownerToken)` is a no-op when `ownerToken` does not match the current session. */
export type MusicController = { start(fadeSec?: number): number; pause(): void; resume(): void; stop(fadeSec: number, ownerToken?: number): void };

/** Ring buffer of the last 20 music-state changes, exposed via diagnostics(). */
type MusicStateEvent = { t: number; event: string; hasSession: boolean; shouldPlay: boolean; loadedPlaying: boolean | null; attempt: number };

export function makeMusicPlayer(engine: MusicEngine) {
  let target: Track | undefined;
  /** Bumped by every change; a load keeps its result only if no change came after it started. */
  let token = 0;
  /** Incremented each time a new session is created. Returned by start(); checked by stop(). */
  let sessionId = 0;
  /** True while music is owned by an active session (playing, paused, or loading). */
  let hasSession = false;
  /** Whether music should be playing (true) or paused (false) in the active session. */
  let shouldPlay = false;
  let loaded: { track: Track; h: MusicHandle; playing: boolean } | null = null;
  let loading: Track | null = null;
  /** Handle that is fading to silence after stop(). Cleared by start() (cancel) or cleanup timer. */
  let fading: MusicHandle | null = null;
  /** Fade-in duration (s) requested via start(fadeSec) before the track finished loading. */
  let pendingFadeSec: number | null = null;
  /** Pause calls in the current session, logged once at stop() (AT-6 #373). */
  let pauseCount = 0;
  let snap: MusicView = { choice: "none", active: false };
  const subs = new Set<() => void>();
  const stateEvents: MusicStateEvent[] = [];

  const logState = (event: string) => {
    const e: MusicStateEvent = { t: Date.now(), event, hasSession, shouldPlay, loadedPlaying: loaded?.playing ?? null, attempt: token };
    stateEvents.push(e);
    if (stateEvents.length > 20) stateEvents.shift();
    console.info("[music_state]", JSON.stringify(e));
  };

  const publish = () => {
    const choice: MusicChoice = loaded?.track.id ?? loading?.id ?? "none";
    const active = hasSession;
    if (choice === snap.choice && active === snap.active) return;
    snap = { choice, active };
    logState("snap_change");
    subs.forEach((f) => f());
  };
  const drop = (h: MusicHandle) => { try { h.remove(); } catch {} };
  /** Stops and unloads everything, voids any in-flight load, cancels any fading handle. */
  const release = () => {
    token++;
    loading = null;
    if (loaded) drop(loaded.h);
    loaded = null;
    if (fading) { drop(fading); fading = null; }
  };
  const follow = () => {
    if (!loaded) return;
    const l = loaded;
    if (shouldPlay === l.playing) return;
    l.playing = shouldPlay;
    try { shouldPlay ? l.h.play() : l.h.pause(); } catch {}
  };
  /** Ensure the loaded or in-flight track matches the target. */
  const sync = () => {
    const want = hasSession ? target : undefined;
    const have = loaded?.track ?? loading;
    if (want && have && have.id === want.id && have.src === want.src) {
      if (loaded) {
        loaded.track = want;
        try { loaded.h.setVolume(want.volume); } catch {}
      } else loading = want;
      return publish();
    }
    release();
    if (want) {
      const mine = token;
      loading = want;
      let p: Promise<MusicHandle>;
      try { p = engine.load(want.src, want.volume); }
      catch (e) { p = Promise.reject(e); }
      p.then(
        (h) => {
          if (mine !== token || !loading) return drop(h);
          const track = loading;
          loading = null;
          loaded = { track, h, playing: false };
          if (track.volume !== want.volume) { try { h.setVolume(track.volume); } catch {} }
          const fs = pendingFadeSec;
          pendingFadeSec = null;
          if (fs !== null && shouldPlay) {
            loaded.playing = true;
            if (h.fadeResume) { h.fadeResume(track.volume, fs); }
            else { try { h.play(); } catch {} }
          } else {
            follow();
          }
          publish();
        },
        () => {
          if (mine !== token) return;
          loading = null;
          // Session stays alive: a load failure is recoverable — the next setTarget() call
          // will retry. Clearing hasSession here left the player dead until the next full
          // start(), which is why picking another sound did nothing after a failed load.
          logState("load_failed");
          publish();
        },
      );
    }
    publish();
  };

  return {
    view: () => snap,
    subscribe(fn: () => void) { subs.add(fn); return () => void subs.delete(fn); },
    /** Dev diagnostics: last 20 state events and current internal state. */
    diagnostics: () => ({ hasSession, shouldPlay, loadedPlaying: loaded?.playing ?? null, loading: loading?.id ?? null, pauseCount, events: [...stateEvents] }),

    /** What the stored choice says should play, or nothing.  A track change mid-session loads the
     *  new track immediately (keeping the playing/paused intent). */
    setTarget(t: Track | undefined) {
      target = t;
      sync();
    },

    /** Start playing the current target.
     *  - Off → load and play with `fadeSec` s fade-in. Returns a new ownership token (> 0).
     *  - FadingOut (same track, started fading) → cancel the fade, ramp back to volume over 0.4 s. Returns a new token.
     *  - Loading or playing (already active) → no-op or resume. Returns 0 (caller is a guest, not the owner).
     *  - Paused → resume with `fadeSec` s fade-in. Returns 0. */
    start(fadeSec = 2): number {
      if (!hasSession && fading) {
        if (target) {
          // fadingOut → cancel the fade and ramp back up.  No reload; position is kept.
          // Reset here only; the !target fallthrough reaches the main reset at line ~206.
          pauseCount = 0;
          sessionId++;
          const mine = ++token; // invalidate the cleanup timer from stop()
          const h = fading;
          fading = null;
          hasSession = true;
          shouldPlay = true;
          loaded = { track: target, h, playing: true };
          if (h.fadeResume) { h.fadeResume(target.volume, 0.4); }
          else { try { h.setVolume(target.volume); h.play(); } catch {} }
          publish();
          void mine;
          return sessionId;
        }
        // No target: drop the fading handle and start a fresh session below.
        drop(fading); fading = null; ++token;
      }

      if (hasSession) {
        if (!loaded && !loading) {
          // A load failure leaves hasSession=true with nothing loaded or loading.
          // Retry instead of returning without doing anything.
          pendingFadeSec = fadeSec;
          shouldPlay = true;
          sync();
          return 0; // guest: existing session, not a new owner
        }
        // Same track already loading or playing → no-op.
        // Was paused → resume.
        if (!shouldPlay) {
          shouldPlay = true;
          if (!loaded) { pendingFadeSec = fadeSec; return 0; }
          loaded.playing = true;
          const h = loaded.h;
          const vol = loaded.track.volume;
          if (h.fadeResume) { h.fadeResume(vol, fadeSec); }
          else { try { h.play(); } catch {} }
        }
        return 0; // guest: existing session, not a new owner
      }

      // Off → start a new session. Record intent even when target is undefined so that
      // setTarget() arriving later (user picks a track) will start music immediately.
      // Defensive: hasSession should always be false here (the block above returns early when
      // it is true), but guard against future refactors that could silently drop the metric.
      if (hasSession) {
        console.info("[music_pauses_per_session]", JSON.stringify({ sessionId, pauses: pauseCount }));
      }
      release();
      sessionId++;
      pauseCount = 0;
      pendingFadeSec = fadeSec;
      hasSession = true;
      shouldPlay = true;
      sync();
      return sessionId;
    },

    /** Fade the music out over 0.4 s and pause it.  No-op when not playing. */
    pause() {
      if (!hasSession || !shouldPlay) return;
      shouldPlay = false;
      if (!loaded) return;
      if (!loaded.playing) return;
      pauseCount++; // counts playing→paused transitions only; intent-only calls before the track loads are not counted
      loaded.playing = false;
      const h = loaded.h;
      if (h.fadePause) { try { h.fadePause(0.4); } catch {} }
      else { try { h.pause(); } catch {} }
    },

    /** Fade the music back in over 0.4 s.  No-op when not paused. */
    resume() {
      if (!hasSession || shouldPlay) return;
      shouldPlay = true;
      if (!loaded) return;
      if (loaded.playing) return;
      loaded.playing = true;
      const h = loaded.h;
      const vol = loaded.track.volume;
      if (h.fadeResume) { try { h.fadeResume(vol, 0.4); } catch {} }
      else { try { h.play(); } catch {} }
    },

    /** Fade the music to silence over `fadeSec` s, then remove the player.
     *  No-op when already off or fading.  `start()` can cancel the fade within the window.
     *  If `ownerToken` is provided, also a no-op when it does not match the current session token
     *  — prevents a stale Create stop from silencing music now owned by the Player. */
    stop(fadeSec: number, ownerToken?: number) {
      if (!hasSession) return;
      if (ownerToken !== undefined && ownerToken !== sessionId) return;
      console.info("[music_pauses_per_session]", JSON.stringify({ sessionId, pauses: pauseCount }));
      hasSession = false;
      shouldPlay = false;
      const h = loaded?.h ?? null;
      const mine = ++token;
      loaded = null;
      loading = null;
      pendingFadeSec = null;
      publish();
      if (!h) return;
      if (h.fade) {
        fading = h;
        h.fade(fadeSec, () => {
          if (mine !== token) return; // cancelled by start() or a new stop()
          fading = null;
          publish();
        });
      } else {
        drop(h);
      }
    },
  };
}
