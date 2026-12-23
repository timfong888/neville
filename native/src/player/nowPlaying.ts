// The app-level audio controller (#161): one session, owned here and not by a screen, so playback keeps
// going while the listener moves between screens. A screen starts a job and reads the state; leaving the
// screen changes nothing. Framework-free; the audio seam is passed in.
import type { MusicController } from "./musicPlayer";
import type { AudioSeam, PlaySession } from "../seams/types";

export type NowPlayingState = {
  status: "idle" | "preparing" | "playing" | "stopped-mid";
  /** Which job: a manifestation's id, or "all" for the Library loop. "" when nothing is. */
  id: string;
  title: string;
  /** Where the control card navigates when tapped. */
  route: string;
  index: number;
  /** Place in the job (a play of the recording, or a recording in the Library). */
  position: number;
  total: number;
  loop: boolean;
  /** Why it ended or did not start, or "". */
  note: string;
  /** How far through the current clip, 0–1. 0 when idle. */
  progress: number;
  /** The id of the Library item that is currently audible. Single source of truth for highlight and bar. */
  itemId: string;
};
/** Clips buffered ahead when a session is retargeted to repeat. No native loop is used after retarget
 *  (the old-prefix clips before the current index would loop back incorrectly if the queue looped).
 *  When the index reaches AHEAD_LOOP - REFILL_THRESHOLD, retarget re-runs to replenish the buffer. */
const AHEAD_LOOP = 400;
const REFILL_THRESHOLD = 50;

const IDLE: NowPlayingState = { status: "idle", id: "", title: "", route: "", index: 0, position: 0, total: 0, loop: false, note: "", progress: 0, itemId: "" };

export type Prepared = { clips: string[]; loop: boolean; /** Put the music player under this session. */ music?: boolean; /** Total seconds for one full pass of the playlist. Used by time mode to compute loop count. */ durationSec?: number; /** Duration in seconds for each individual recording in pass order. Used by fixedTimeStop for per-recording stop decisions. */ itemDurations?: number[]; /** True when the first recording alone exceeds the fixed-time limit; caller should warn the listener. */ warn?: boolean; at(index: number): { title: string; position: number; total: number; itemId: string } };
/** What to play. `title` is the lock screen's; `at` gives the title and place shown for a position. */
export type PlayJob = { id: string; title: string; route: string; empty: string; prepare(): Promise<Prepared | null> };

/** True whenever a session is active (playing or stopped mid-way). */
export const isActive = (s: NowPlayingState) => s.status === "playing" || s.status === "stopped-mid";
/** @deprecated use isActive */
export const showsBar = isActive;

export function makeNowPlaying(audio: Pick<AudioSeam, "configure" | "open" | "opened">, mc?: MusicController) {
  let state = IDLE;
  const subs = new Set<() => void>();
  let session: PlaySession | null = null;
  // Counts starts and stops, so a report from a session that was replaced or stopped is ignored.
  let run = 0;
  let wrapPending: ReturnType<typeof setTimeout> | null = null;
  // The Prepared from the session that is currently playing. Used by atIndex() so callers can
  // look up prev/next items without touching the prefetch queue (which has a different snapshot).
  let currentPrepared: Prepared | null = null;
  // Counts retargets, so only the last of several quick changes is applied.
  let retargets = 0;
  // A retarget asked for while the session was still preparing.
  let waiting: { jobFor: (itemId: string) => PlayJob; resolve: (v: boolean) => void } | null = null;
  // Auto-refill: when the index reaches refillAt, retarget with refillJobFor to extend the buffer.
  let refillJobFor: ((itemId: string) => PlayJob) | null = null;
  let refillAt: number | null = null;
  // Snapshot of `retargets` when refillAt was last scheduled. If a user retarget increments
  // `retargets` after scheduling but before the threshold fires, skip the refill to avoid
  // invalidating the in-flight user retarget.
  let refillSeq = 0;
  const set = (p: Partial<NowPlayingState>) => ((state = { ...state, ...p }), subs.forEach((f) => f()));
  const end = (patch: Partial<NowPlayingState> = {}) => {
    run++;
    if (wrapPending) { clearTimeout(wrapPending); wrapPending = null; }
    session?.stop();
    session = null;
    currentPrepared = null;
    waiting?.resolve(false); waiting = null;
    refillJobFor = null; refillAt = null; refillSeq = 0;
    state = IDLE;
    set(patch);
  };
  const player = {
    state: () => state,
    subscribe: (fn: () => void) => (subs.add(fn), () => void subs.delete(fn)),
    /** Session identity counter — increments each time a session starts or stops.
     *  Callers can compare before and after an async retarget to detect a session change. */
    epoch: () => run,
    /** Replaces whatever is playing with this job. */
    async play(job: PlayJob) {
      end();
      const mine = run;
      const seen = audio.opened();
      const attemptId = `${job.id}:${mine}`;
      let failLogged = false;
      const logFail = (reason: string) => {
        if (failLogged) return;
        failLogged = true;
        console.info("[play_failed]", JSON.stringify({ attemptId, reason }));
      };
      set({ id: job.id, title: job.title, route: job.route, status: "preparing" });
      try {
        await audio.configure().catch(() => {});
        const p = await job.prepare();
        if (mine !== run) return;
        // Another session opened while this one was preparing: the later request wins.
        if (audio.opened() !== seen) { mc?.stop(1); return end(); }
        if (!p) {
          mc?.stop(1);
          logFail("no_audio");
          return end({ id: job.id, note: job.empty });
        }
        // Last index from onState; used to detect wrap transitions (index changes during false).
        let lastOnStateIndex: number | null = null;
        // Wrap-detect: same logic as audio.native — 50 ms window to confirm wrap vs. real pause.
        // Index changing during false → confirmed wrap (cancel timer). No change → real external
        // pause → stopped-mid and mc.pause(). `mine !== run` guards stale timers after end().
        const s = audio.open(p.clips, {
          title: job.title,
          loop: p.loop,
          onState: (st) => {
            if (mine !== run) return;
            if (refillAt !== null && st.index >= refillAt && retargets === refillSeq) {
              const savedRefillAt = refillAt;
              refillAt = null;
              const jf = refillJobFor; refillJobFor = null;
              if (jf) {
                const savedRefillSeq = refillSeq;
                void player.retarget(jf).then((ok) => {
                  // Restore the refill schedule when retarget returns false (prepare failed or
                  // recording not found) so a later status update can retry. Only restore if no
                  // user retarget fired concurrently (would have set refillJobFor itself).
                  // Also check mine === run: if the session ended and a new one started, end()
                  // cleared refillAt/refillJobFor but did not reset retargets, so the epoch-
                  // unguarded check would restore the old refill into the replacement session.
                  if (!ok && mine === run && retargets === savedRefillSeq + 1 && refillAt === null) {
                    refillAt = savedRefillAt;
                    refillJobFor = jf;
                    refillSeq = retargets;
                  }
                }).catch(() => {
                  console.warn("[auto_refill_failed]", JSON.stringify({ attemptId }));
                  if (mine === run && retargets === savedRefillSeq + 1 && refillAt === null) {
                    refillAt = savedRefillAt;
                    refillJobFor = jf;
                    refillSeq = retargets;
                  }
                });
              }
            }
            if (st.failed) {
              if (wrapPending) { clearTimeout(wrapPending); wrapPending = null; }
              mc?.stop(1);
              logFail("playback_failed");
              return end({ id: job.id, note: "This recording could not be played." });
            }
            if (st.ended) {
              if (wrapPending) { clearTimeout(wrapPending); wrapPending = null; }
              mc?.stop(st.replaced ? 1 : 5); // stop music on replacement too (issue 519)
              return end(st.replaced ? {} : { id: job.id, note: "Finished." });
            }
            const indexChanged = lastOnStateIndex !== null && lastOnStateIndex !== st.index;
            if (st.playing) {
              if (wrapPending) { clearTimeout(wrapPending); wrapPending = null; }
              // Resume music whenever voice is playing and music was paused. Using `else if`
              // here skipped this call when a second playing=false re-armed wrapPending after
              // the first timer fired mc.pause() — leaving music silently paused (issue 596).
              if (state.status === "stopped-mid") mc?.resume(); // voice resumed externally
              set({ status: "playing", index: st.index, progress: st.progress ?? state.progress, ...(currentPrepared ?? p).at(st.index) });
            } else if (indexChanged) {
              // Index changed during false → confirmed wrap in progress. Cancel any pending timer.
              if (wrapPending) { clearTimeout(wrapPending); wrapPending = null; }
            } else if (!wrapPending && !st.loopWrap) {
              // playing→false with same index: real external pause confirmed after 50 ms if no
              // index-change event arrives. Lock screen, AirPods, phone call.
              // loopWrap=true means expo-audio fired didJustFinish on the last clip — skip the timer.
              wrapPending = setTimeout(() => {
                if (mine !== run) return;
                wrapPending = null;
                set({ status: "stopped-mid" });
                mc?.pause();
              }, 50);
            }
            lastOnStateIndex = st.index;
          },
        });
        session = s;
        currentPrepared = p;
        set({ status: "playing", index: 0, loop: p.loop, ...p.at(0) });
        s.play();
        if (p.music) mc?.start(2);
        else mc?.stop(1);
        if (waiting) {
          const { jobFor, resolve } = waiting;
          waiting = null;
          player.retarget(jobFor).then(resolve).catch(() => resolve(false));
        }
      } catch {
        if (mine === run) {
          mc?.stop(1);
          logFail("prepare_error");
          end({ id: job.id, note: "Could not start playing." });
        }
      }
    },
    /**
     * Makes the running session carry on, from the recording now audible, as the job `jobFor` builds for
     * it (#828). The clip playing or paused is not touched: no new session, no pause, no resume. Clips are
     * expected to alternate recording, pause. Asked while preparing, it is applied once the session opens.
     * A job that does not hold the audible recording replaces the session while playing; while paused it
     * cannot without starting audio, so this answers false and the caller rebuilds at the next Play.
     */
    async retarget(jobFor: (itemId: string) => PlayJob): Promise<boolean> {
      if (state.status === "idle") return true;
      const ticket = ++retargets;
      if (state.status === "preparing") {
        waiting?.resolve(false);
        return new Promise<boolean>((resolve) => { waiting = { jobFor, resolve }; });
      }
      const mine = run;
      let id = state.itemId;
      let attempts = 0;
      for (;;) {
        if (++attempts > 3) return false;
        const job = jobFor(id);
        const p = await job.prepare().catch(() => null);
        // Session changed under us: treat as not applied so callers can rebuild.
        // A newer ticket superseded this one: the newer retarget will apply it.
        if (mine !== run) return false;
        // A newer user retarget superseded this one; it will apply the buffer change itself.
        // Returning true here is safe: the newer ticket holds the latest jobFor, so the buffer
        // will be updated. Auto-refills cannot take this branch by mistake because refillSeq
        // is snapshotted at scheduling time — any user retarget that increments `retargets`
        // also makes refillSeq !== retargets, so the auto-refill is skipped at the threshold.
        if (ticket !== retargets) return true;
        const old = currentPrepared;
        // A job that cannot be prepared leaves the audio as it is: repeat never stops or restarts it.
        if (!p || !old || !session?.requeue) {
          // Re-arm the auto-refill trigger so the existing loop does not silently drain.
          // By this point ticket === retargets (the check above returned early if superseded).
          if (refillAt !== null) refillSeq = ticket;
          return false;
        }
        let pendingPrepared: typeof currentPrepared = null;
        let audible = id;
        let at = 0;
        // Values captured inside the callback, used after requeue returns in native-loop mode.
        let cbNext = 0; let cbN = 0; let cbOldEntry: ReturnType<Prepared['at']> | null = null;
        const requeueResult = session.requeue((now) => {
          at = now;
          audible = old.at(now).itemId;
          let found = 0;
          while (found < p.clips.length && p.at(found).itemId !== audible) found += 2;
          if (found >= p.clips.length) return null;
          // Where the clip after the current one sits in the new job.
          const next = found + (now % 2 === 1 ? 2 : 1);
          const n = p.clips.length;
          cbNext = next; cbN = n; cbOldEntry = old.at(now);
          let upcoming = p.clips.slice(next);
          if (p.loop) {
            // The queue is made a whole number of passes long, so where the clips behind the current one
            // already match the new job, the engine's own loop is exact for good.
            const length = Math.ceil((now + 1 + AHEAD_LOOP) / n) * n;
            upcoming = Array.from({ length: length - now - 1 }, (_, i) => p.clips[(next + i) % n]);
          }
          // Eagerly resolve old.at for indices 0..now to break the O(N) closure chain
          // that grows each time retarget is called without a full stop.
          const oldAt = Array.from({ length: now + 1 }, (_, i) => old.at(i));
          pendingPrepared = {
            ...p,
            clips: [...old.clips.slice(0, now + 1), ...upcoming],
            at: (i) => (i <= now ? oldAt[i] : p.at((next - 1 + i - now) % n)),
          };
          return upcoming;
        }, p.loop);
        // requeueResult === null means the native queue was not updated (guard fired or recording not found).
        // Only commit currentPrepared and state when the queue was actually updated.
        const applied = requeueResult !== null && pendingPrepared !== null;
        if (applied) {
          if (requeueResult === true && p.loop) {
            // Native looping: prefix was removed so native index 0 is now the current clip.
            // Rebuild pendingPrepared without the old prefix so onState indices align with the
            // native queue. Size to a whole number of rotation passes (cbN clips) so the
            // playlist loop wraps at the right boundary.
            const n = cbN; const next = cbNext; const curEntry = cbOldEntry!;
            const nativeQueueSize = Math.ceil(AHEAD_LOOP / n) * n;
            const nativeUpcoming = Array.from({ length: nativeQueueSize - 1 }, (_, i) => p.clips[(next + i) % n]);
            pendingPrepared = {
              ...p,
              clips: [old.clips[at], ...nativeUpcoming],
              at: (i) => i === 0 ? curEntry : p.at((next + i - 1) % n),
            };
          }
          currentPrepared = pendingPrepared;
          // After native prefix removal the current clip is at native index 0; use that for display.
          const displayAt = requeueResult === true ? 0 : at;
          set({ id: job.id, route: job.route, loop: p.loop, ...currentPrepared!.at(displayAt) });
          if (p.loop && requeueResult !== true) {
            // Buffer mode (web or native fallback): schedule auto-refill.
            refillJobFor = jobFor;
            refillAt = currentPrepared!.clips.length - REFILL_THRESHOLD;
            refillSeq = retargets;
          } else {
            // Native looping active (requeueResult === true) or non-looping: no auto-refill needed.
            refillJobFor = null; refillAt = null; refillSeq = 0;
          }
          return true;
        }
        // The recording changed while the job was being prepared: build one for the new recording.
        if (audible === id) break;
        id = audible;
      }
      // Guard against a concurrent session replacement before calling player.play.
      if (mine !== run) return false;
      if (state.status !== "playing") return false;
      await player.play(jobFor(id));
      // player.play() is void; check state to detect prepare failures that left audio idle.
      // Cast to NowPlayingState["status"] to escape CFA narrowing from the guard above.
      return (state.status as NowPlayingState["status"]) !== "idle";
    },
    /** Pauses playback, retaining position → stopped-mid state. UI "Stop" action. */
    pause: () => void (state.status === "playing" && (session?.pause(), mc?.pause(), set({ status: "stopped-mid" }))),
    /** Resumes from stopped-mid. UI "Resume" action. */
    resume() {
      if (state.status !== "stopped-mid") return;
      if (wrapPending) { clearTimeout(wrapPending); wrapPending = null; } // prevent stale timer re-pausing
      session?.play();
      mc?.resume();
      set({ status: "playing" });
    },
    /** Ends the session and returns to idle. UI "Start over" and hard-stop. */
    stop: (onlyId?: string) => void ((!onlyId || state.id === onlyId) && (mc?.stop(1), end())),
    /** A Library item was renamed (#728). Playback goes on; the bar and the lock screen show the new
     *  title when that item is audible, and the session's own lookup gives it from now on, so a status
     *  report does not bring the old one back. Other items in a playlist keep theirs. */
    setItemTitle(itemId: string, title: string) {
      if (currentPrepared) {
        const prevAt = currentPrepared.at;
        currentPrepared.at = (i) => {
          const entry = prevAt(i);
          return entry.itemId === itemId ? { ...entry, title } : entry;
        };
      }
      if (state.itemId !== itemId || !isActive(state)) return;
      set({ title });
      session?.updateTitle?.(title);
    },
    /** Look up an item in the currently-playing Prepared by clip index. Never reads the prefetch
     *  queue — always reflects what is audible right now. Returns null when nothing is playing or
     *  when the index is past the end of a non-looping session. For looping sessions, wraps. */
    atIndex(i: number) {
      if (!currentPrepared) return null;
      const len = currentPrepared.clips.length;
      if (len === 0 || i < 0) return null;
      if (i >= len) {
        if (!currentPrepared.loop) return null;
        i = i % len;
      }
      return currentPrepared.at(i);
    },
  };
  return player;
}
