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
    cur.volume = volume;

    let removed = false;
    let next: ReturnType<typeof createAudioPlayer> | null = null;
    let crossfadeTimer: ReturnType<typeof setInterval> | null = null;
    let currentVolume = volume;
    /** Cancels the most recent rampSteps call so its done callback cannot fire. */
    let cancelRamp: (() => void) | null = null;
    /** Cancels an in-progress doCrossfade so its volume steps and swap callback are skipped. */
    let cancelCrossfade: (() => void) | null = null;

    // Check duration immediately (available when player is already cached/loaded synchronously).
    // If not yet known, start with native loop and poll until duration becomes available.
    const knownDuration = Number.isFinite(cur.duration) && cur.duration > 0 ? cur.duration : null;
    if (knownDuration !== null) {
      cur.loop = false;
      scheduleCrossfade(knownDuration);
    } else {
      cur.loop = true; // native loop as fallback; upgraded once duration is known
      const pollId = setInterval(() => {
        if (removed) { clearInterval(pollId); return; }
        const d = cur.duration;
        if (Number.isFinite(d) && d > 0) {
          clearInterval(pollId);
          cur.loop = false;
          scheduleCrossfade(d);
        }
      }, POLL_MS);
    }

    function scheduleCrossfade(duration: number) {
      if (crossfadeTimer) clearInterval(crossfadeTimer);
      crossfadeTimer = setInterval(() => {
        if (removed) { clearInterval(crossfadeTimer!); crossfadeTimer = null; return; }
        if (next) return; // crossfade already in progress
        const remaining = duration - cur.currentTime;
        if (remaining > 0 && remaining <= CROSSFADE_SEC) {
          clearInterval(crossfadeTimer!); crossfadeTimer = null;
          doCrossfade(remaining);
        }
      }, POLL_MS);
    }

    function doCrossfade(fadeSec: number) {
      if (removed) return;
      next = createAudioPlayer(src);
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
          try { cur.pause(); cur.remove(); } catch {}
          cur = next!;
          next = null;
          scheduleCrossfade(cur.duration ?? 0); // reschedule for the new player
        }
      }, fadeSec * 1000 + stepMs);
    }

    return {
      play: () => { cur.play(); next?.play(); },
      pause: () => { cur.pause(); next?.pause(); },
      setVolume: (v) => {
        currentVolume = v;
        cur.volume = v;
        if (next) next.volume = v;
      },
      remove: () => {
        removed = true;
        cancelRamp?.(); cancelRamp = null;
        if (crossfadeTimer) { clearInterval(crossfadeTimer); crossfadeTimer = null; }
        try { cur.remove(); } catch {}
        try { next?.remove(); } catch {}
        next = null;
      },
      fade(durationSec, done) {
        // If the platform player exposes a native fade hook (e.g. in tests), use it directly.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        if (typeof (cur as any).fade === "function") {
          cancelRamp?.(); cancelRamp = null;
          (cur as any).fade(durationSec);
          if (done) setTimeout(done, (durationSec + 0.5) * 1000);
          return;
        }
        cancelCrossfade?.(); cancelCrossfade = null;
        if (crossfadeTimer) { clearInterval(crossfadeTimer); crossfadeTimer = null; }
        if (next) { try { next.remove(); } catch {} next = null; }
        cancelRamp?.();
        cancelRamp = rampSteps(cur, cur.volume, 0, durationSec, () => {
          cancelRamp = null;
          if (!removed) { try { cur.remove(); } catch {} }
          done?.();
        });
      },
      fadePause(fadeSec) {
        // If the platform player exposes a native hook (e.g. in tests), use it directly.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        if (typeof (cur as any).fadePause === "function") { cancelRamp?.(); cancelRamp = null; (cur as any).fadePause(fadeSec); return; }
        // Only cancel an active crossfade (next !== null). Clearing crossfadeTimer when next
        // is null destroys the loop scheduler and permanently disables the loop after any pause.
        if (next) {
          cancelCrossfade?.(); cancelCrossfade = null;
          if (crossfadeTimer) { clearInterval(crossfadeTimer); crossfadeTimer = null; }
          try { next.pause(); next.remove(); } catch {}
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
        // If the platform player exposes a native hook (e.g. in tests), use it directly.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        if (typeof (cur as any).fadeResume === "function") { cancelRamp?.(); cancelRamp = null; (cur as any).fadeResume(targetVolume, fadeSec); return; }
        cancelRamp?.();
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
