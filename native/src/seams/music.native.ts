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
}

function rampSteps(
  h: ReturnType<typeof createAudioPlayer>,
  from: number,
  to: number,
  durationSec: number,
  done?: () => void,
  isCancelled?: () => boolean,
) {
  const STEPS = 10;
  const stepMs = (durationSec * 1000) / STEPS;
  for (let i = 1; i <= STEPS; i++) {
    const v = from + (to - from) * (i / STEPS);
    setTimeout(() => { if (isCancelled?.()) return; try { h.volume = v; } catch {} }, i * stepMs);
  }
  if (done) setTimeout(done, durationSec * 1000 + stepMs);
}

const engine: MusicEngine = {
  async load(src, volume) {
    let cur = createAudioPlayer(src);
    cur.volume = volume;

    let removed = false;
    let pausing = false;
    // True from pause()/fadePause() until play()/fadeResume(). While it is true nothing may start a
    // player: the loop scheduler keeps polling but must not begin a crossfade (#519 review).
    let paused = false;
    let fadeGen = 0;
    let next: ReturnType<typeof createAudioPlayer> | null = null;
    let crossfadeTimer: ReturnType<typeof setInterval> | null = null;
    let cancelCrossfade: (() => void) | null = null;
    let currentVolume = volume;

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
        if (next || paused) return; // crossfade in progress, or paused: start nothing
        const remaining = duration - cur.currentTime;
        if (remaining > 0 && remaining <= CROSSFADE_SEC) {
          clearInterval(crossfadeTimer!); crossfadeTimer = null;
          doCrossfade(remaining);
        }
      }, POLL_MS);
    }

    function doCrossfade(fadeSec: number) {
      if (removed || paused) return;
      next = createAudioPlayer(src);
      next.volume = 0;
      next.play();

      let xfadeCancelled = false;
      const thisCancel = () => { xfadeCancelled = true; };
      cancelCrossfade = thisCancel;

      const STEPS = 20;
      const stepMs = (fadeSec * 1000) / STEPS;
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
          scheduleCrossfade(cur.duration ?? 0); // reschedule for the new player
        }
      }, fadeSec * 1000 + stepMs);
    }

    // A player paused in the last moments of the track has nothing left to play, and the scheduler
    // only crossfades while time remains. Rewind it so a resume is never silent.
    function rewindIfSpent() {
      const d = cur.duration;
      if (!Number.isFinite(d) || d <= 0) return;
      if (d - cur.currentTime <= 0.05) { try { void cur.seekTo(0); } catch {} }
    }

    return {
      play: () => { if (removed) return; paused = false; pausing = false; fadeGen++; rewindIfSpent(); cur.volume = currentVolume; cur.play(); next?.play(); },
      pause: () => { if (removed) return; paused = true; cur.pause(); next?.pause(); },
      setVolume: (v) => {
        currentVolume = v;
        cur.volume = v;
        if (next) next.volume = v;
      },
      remove: () => {
        removed = true;
        cancelCrossfade?.(); cancelCrossfade = null;
        if (crossfadeTimer) { clearInterval(crossfadeTimer); crossfadeTimer = null; }
        kill(cur);
        kill(next);
        next = null;
      },
      fade(durationSec) {
        // Cancel any in-progress crossfade: stop its volume steps, clear scheduler, remove next.
        cancelCrossfade?.(); cancelCrossfade = null;
        if (crossfadeTimer) { clearInterval(crossfadeTimer); crossfadeTimer = null; }
        // Mid-crossfade, keep whichever player is louder so the fade-out has no hard cut.
        if (next) {
          if (next.volume > cur.volume) { kill(cur); cur = next; } else kill(next);
          next = null;
        }
        // If the platform player exposes a native fade hook (e.g. in tests), use it directly.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        if (typeof (cur as any).fade === "function") { (cur as any).fade(durationSec); return; }
        rampSteps(cur, cur.volume, 0, durationSec, () => {
          if (!removed) { removed = true; kill(cur); }
        });
      },
      fadePause(fadeSec) {
        if (removed) return;
        paused = true;
        // Only cancel the crossfade when one is actually in progress (next !== null).
        // Clearing crossfadeTimer when next === null would destroy the loop scheduler,
        // permanently silencing the track after any soft pause.
        if (next) {
          cancelCrossfade?.(); cancelCrossfade = null;
          if (crossfadeTimer) { clearInterval(crossfadeTimer); crossfadeTimer = null; }
          kill(next);
          next = null;
        }
        // If the platform player exposes a native hook (e.g. in tests), use it directly.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        if (typeof (cur as any).fadePause === "function") { (cur as any).fadePause(fadeSec); return; }
        const startVol = cur.volume;
        pausing = true;
        const gen = ++fadeGen;
        rampSteps(cur, startVol, 0, fadeSec, () => {
          if (fadeGen !== gen || !pausing) return;
          pausing = false;
          try { cur.volume = startVol; cur.pause(); } catch {}
        }, () => fadeGen !== gen);
      },
      fadeResume(targetVolume, fadeSec) {
        if (!removed) paused = false;
        // If the platform player exposes a native hook (e.g. in tests), use it directly.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        if (typeof (cur as any).fadeResume === "function") { (cur as any).fadeResume(targetVolume, fadeSec); return; }
        if (removed) return;
        pausing = false;
        fadeGen++;
        rewindIfSpent();
        try { cur.volume = 0; cur.play(); } catch {}
        rampSteps(cur, 0, targetVolume, fadeSec);
        // Restart the crossfade scheduler if fadePause cancelled it during an active crossfade.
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
