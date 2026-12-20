// The phone's music engine (#184): one looping expo-audio player per load. The rules (one at a time, a late
// load never plays) live in player/musicPlayer.ts; this only makes and removes players.
// Crossfade loop: when the track's duration is known, a second player starts CROSSFADE_SEC before the
// first ends (equal-power crossfade) and the first is removed. Falls back to p.loop=true when unknown.
import { createAudioPlayer } from "expo-audio";
import { type MusicEngine, makeMusicPlayer } from "../player/musicPlayer";

/** How many seconds before track end the crossfade begins. */
const CROSSFADE_SEC = 6;
/** Poll interval for the crossfade scheduler (ms). */
const POLL_MS = 500;

type Player = ReturnType<typeof createAudioPlayer>;

// Dev-only active-player counter (#543 guard). Incremented on createAudioPlayer,
// decremented on kill(). CI Maestro flows read this via a testID element in PlayOptions.
// P0 fix from 543 arch review: CI must build with -configuration Debug (not Release)
// so __DEV__ is true and the counter + testID element survive dead-code elimination.
let _devActivePlayers = 0;
const _isDev = typeof __DEV__ !== "undefined" ? __DEV__ : typeof process !== "undefined";
export const __devMusicPlayerCount = _isDev ? () => _devActivePlayers : undefined;

/**
 * Stops a player, then lets it go. Always use this, never `remove()` alone.
 * On iOS, expo-audio's `remove()` only drops the player from its registry: it does not pause.
 * The sound carries on until the JS object is garbage collected. That is why Off and a track
 * change left the old track playing on a phone (#519, #184, #434) while every test passed.
 */
function kill(p: Player | null | undefined) {
  if (!p) return;
  try { p.pause(); } catch {}
  try { p.remove(); } catch {}
  _devActivePlayers = Math.max(0, _devActivePlayers - 1);
}

/** Returns a cancel function that prevents any pending step or done callback from firing. */
function rampSteps(
  h: ReturnType<typeof createAudioPlayer>,
  from: number,
  to: number,
  durationSec: number,
  done?: () => void,
): () => void {
  const STEPS = 10;
  const stepMs = (durationSec * 1000) / STEPS;
  let cancelled = false;
  for (let i = 1; i <= STEPS; i++) {
    const v = from + (to - from) * (i / STEPS);
    setTimeout(() => { if (!cancelled) { try { h.volume = v; } catch {} } }, i * stepMs);
  }
  if (done) setTimeout(() => { if (!cancelled) done(); }, durationSec * 1000 + stepMs);
  return () => { cancelled = true; };
}

const engine: MusicEngine = {
  async load(src, volume) {
    let cur = createAudioPlayer(src);
    _devActivePlayers++;
    cur.volume = volume;

    let removed = false;
    // True from pause()/fadePause() until play()/fadeResume(). While it is true nothing may start a
    // player: the loop scheduler keeps polling but must not begin a crossfade (#519 review).
    let paused = false;
    let next: ReturnType<typeof createAudioPlayer> | null = null;
    let crossfadeTimer: ReturnType<typeof setInterval> | null = null;
    let currentVolume = volume;
    /** Cancels the most recent rampSteps call so its done callback cannot fire. */
    let cancelRamp: (() => void) | null = null;
    /** Cancels an in-progress doCrossfade so its volume steps and swap callback are skipped. */
    let cancelCrossfade: (() => void) | null = null;

    // Always keep loop=true as a safety floor: if the crossfade scheduler is ever missed
    // (timer throttled, NaN duration after swap), the track loops natively rather than
    // going silent. The crossfade is an optional equal-power enhancement on top (issue 596).
    cur.loop = true;

    // Check duration immediately (available when player is already cached/loaded synchronously).
    // If not yet known, poll until duration becomes available to schedule the crossfade.
    const knownDuration = Number.isFinite(cur.duration) && cur.duration > 0 ? cur.duration : null;
    if (knownDuration !== null) {
      scheduleCrossfade(knownDuration);
    } else {
      const pollId = setInterval(() => {
        if (removed) { clearInterval(pollId); return; }
        const d = cur.duration;
        if (Number.isFinite(d) && d > 0) {
          clearInterval(pollId);
          scheduleCrossfade(d);
        }
      }, POLL_MS);
    }

    function scheduleCrossfade(duration: number) {
      if (crossfadeTimer) clearInterval(crossfadeTimer);
      crossfadeTimer = setInterval(() => {
        if (removed) { clearInterval(crossfadeTimer!); crossfadeTimer = null; return; }
        if (next || paused) return; // crossfade in progress, or paused: start nothing
        const remaining = duration - cur.currentTime;
        if (remaining > 0 && remaining <= CROSSFADE_SEC) {
          clearInterval(crossfadeTimer!); crossfadeTimer = null;
          doCrossfade(remaining);
        }
      }, POLL_MS);
    }

    /** Start poll-or-schedule for cur after a crossfade swap, mirroring initial setup. */
    function rescheduleAfterSwap() {
      const d = cur.duration;
      if (Number.isFinite(d) && d > 0) {
        scheduleCrossfade(d);
      } else {
        // Duration unknown (player just started decoding). Keep loop=true as floor and poll.
        const pollId = setInterval(() => {
          if (removed) { clearInterval(pollId); return; }
          const d2 = cur.duration;
          if (Number.isFinite(d2) && d2 > 0) {
            clearInterval(pollId);
            scheduleCrossfade(d2);
          }
        }, POLL_MS);
      }
    }

    function doCrossfade(fadeSec: number) {
      if (removed || paused) return;
      next = createAudioPlayer(src);
      _devActivePlayers++;
      next.loop = true; // safety floor: never ends silently if the swap is interrupted
      next.volume = 0;
      next.play();

      const STEPS = 20;
      const stepMs = (fadeSec * 1000) / STEPS;
      let xfadeCancelled = false;
      const thisCancel = () => { xfadeCancelled = true; };
      cancelCrossfade = thisCancel;
      for (let i = 1; i <= STEPS; i++) {
        const t = i / STEPS;
        // Equal-power curve: total energy = cos² + sin² = constant
        const v1 = Math.cos((t * Math.PI) / 2) * currentVolume;
        const v2 = Math.sin((t * Math.PI) / 2) * currentVolume;
        setTimeout(() => {
          if (!removed && !xfadeCancelled) {
            try { cur.volume = v1; next!.volume = v2; } catch {}
          }
        }, i * stepMs);
      }

      setTimeout(() => {
        if (cancelCrossfade === thisCancel) cancelCrossfade = null;
        if (!removed && !xfadeCancelled) {
          kill(cur);
          cur = next!;
          next = null;
          // Reschedule the next crossfade. `cur.duration` may be NaN right after the swap
          // (player still decoding); rescheduleAfterSwap() polls until it is known, while
          // cur.loop=true ensures the track loops natively in the meantime (issue 596).
          rescheduleAfterSwap();
        }
      }, fadeSec * 1000 + stepMs);
    }

    // A player paused in the last moments of the track has nothing left to play, and the scheduler
    // only crossfades while time remains. Rewind it so a resume is never silent.
    function rewindIfSpent() {
      const d = cur.duration;
      if (!Number.isFinite(d) || d <= 0) return;
      // Under one scheduler poll left: it would end before the next poll could crossfade.
      if (d - cur.currentTime <= (POLL_MS + 100) / 1000) { try { void cur.seekTo(0); } catch {} }
    }

    return {
      play: () => { if (removed) return; paused = false; rewindIfSpent(); cur.play(); next?.play(); },
      pause: () => { if (removed) return; paused = true; cur.pause(); next?.pause(); },
      setVolume: (v) => {
        currentVolume = v;
        cur.volume = v;
        if (next) next.volume = v;
      },
      remove: () => {
        removed = true;
        cancelRamp?.(); cancelRamp = null;
        cancelCrossfade?.(); cancelCrossfade = null;
        if (crossfadeTimer) { clearInterval(crossfadeTimer); crossfadeTimer = null; }
        kill(cur);
        kill(next);
        next = null;
      },
      fade(durationSec, done) {
        // If the platform player exposes a native fade hook (e.g. in tests), use it directly.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        if (typeof (cur as any).fade === "function") {
          if (next) { kill(next); next = null; }
          cancelRamp?.(); cancelRamp = null;
          (cur as any).fade(durationSec);
          if (done) setTimeout(done, (durationSec + 0.5) * 1000);
          return;
        }
        cancelCrossfade?.(); cancelCrossfade = null;
        if (crossfadeTimer) { clearInterval(crossfadeTimer); crossfadeTimer = null; }
        // Mid-crossfade, keep whichever player is louder so the fade-out has no hard cut.
        if (next) {
          if (next.volume > cur.volume) { kill(cur); cur = next; } else kill(next);
          next = null;
        }
        cancelRamp?.();
        cancelRamp = rampSteps(cur, cur.volume, 0, durationSec, () => {
          cancelRamp = null;
          if (!removed) { removed = true; kill(cur); }
          done?.();
        });
      },
      fadePause(fadeSec) {
        if (removed) return;
        paused = true;
        // If the platform player exposes a native hook (e.g. in tests), use it directly.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        if (typeof (cur as any).fadePause === "function") { cancelRamp?.(); cancelRamp = null; (cur as any).fadePause(fadeSec); return; }
        // Only cancel an active crossfade (next !== null). Clearing crossfadeTimer when next
        // is null destroys the loop scheduler and permanently disables the loop after any pause.
        if (next) {
          cancelCrossfade?.(); cancelCrossfade = null;
          if (crossfadeTimer) { clearInterval(crossfadeTimer); crossfadeTimer = null; }
          // Keep the louder player (as fade() does): no hard cut, and it has the most track left.
          if (next.volume > cur.volume) { kill(cur); cur = next; } else kill(next);
          next = null;
        }
        cancelRamp?.();
        const startVol = cur.volume;
        cancelRamp = rampSteps(cur, startVol, 0, fadeSec, () => {
          cancelRamp = null;
          try { cur.volume = startVol; cur.pause(); } catch {}
        });
      },
      fadeResume(targetVolume, fadeSec) {
        if (removed) return;
        paused = false;
        // If the platform player exposes a native hook (e.g. in tests), use it directly.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        if (typeof (cur as any).fadeResume === "function") { cancelRamp?.(); cancelRamp = null; (cur as any).fadeResume(targetVolume, fadeSec); return; }
        cancelRamp?.();
        rewindIfSpent();
        try { cur.volume = 0; cur.play(); } catch {}
        cancelRamp = rampSteps(cur, 0, targetVolume, fadeSec, () => { cancelRamp = null; });
        // Restart the scheduler only if fadePause cancelled it (i.e. a crossfade was active).
        if (!crossfadeTimer && !next) {
          const d = cur.duration;
          if (Number.isFinite(d) && d > 0) scheduleCrossfade(d);
        }
      },
    };
  },
};

/** The only music player in the app. */
export const musicPlayer = makeMusicPlayer(engine);
