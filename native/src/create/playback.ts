// Plays a Create result and reports the line being spoken. A recording plays through the
// audio seam, so it has the same background and lock-screen audio as the Player (#153).
// Without one, the device reads the script if it can speak, else the lines are shown in
// time; both of those need the app in the foreground.
import { type Made, lineAt } from "@/lib/create";
import { gapClip } from "@/lib/playerQueue";
import { LOOP_GAP_MS, createGapName } from "../player/loop";
import { audio } from "../seams/audio";
import type { PlaySession, PlayState } from "../seams/types";
import type { MusicController } from "../player/musicPlayer";

export type Events = {
  onLine(i: number): void; onEnd(): void; onError(message: string): void; onPlaying(playing: boolean): void;
  /** Something that will not stop playback now but may limit it, to show on screen. */
  onWarn?(message: string): void;
};
export type Playback = {
  stop(): void;
  /** False once it has ended, failed or been stopped. */
  active(): boolean;
  /** Continues after a pause that did not come from the screen: a call, the lock screen, another app. */
  resume(): void;
  /** True when the app leaving the foreground silences it, so the screen should stop it and say so. */
  foregroundOnly: boolean;
};

/** Optional: repeat the recording until stopped, and put the music player under it (#157, #163, #184). */
export type PlayOptions = { loop?: boolean; /** A soft bell in the pause between rounds; only with `loop`. */ bell?: boolean; music?: boolean; /** Music controller to start/stop alongside the voice (#596). */ mc?: MusicController };

/** Starts playback. No event fires after `stop`. */
export function play(made: Made, ev: Events, opts: PlayOptions = {}): Playback {
  let live = true;
  // Set before the player starts: a player that fails at once reports through `guard` straight away.
  let end: () => void = () => undefined;
  const stop = () => {
    live = false;
    end();
  };
  const guard: Events = {
    onLine: (i) => live && ev.onLine(i),
    onEnd: () => live && (stop(), ev.onEnd()),
    onError: (m) => live && (stop(), ev.onError(m)),
    onPlaying: (p) => live && ev.onPlaying(p),
    onWarn: (m) => live && ev.onWarn?.(m),
  };
  let resume = () => {};
  if (made.recording) {
    const f = playFile(made, made.recording, guard, opts);
    end = f.stop;
    resume = f.resume;
  } else end = readAloud(made.lines, guard);
  // A start that already failed or ended has stopped; release what it made.
  if (!live) end();
  return { stop, active: () => live, resume: () => live && resume(), foregroundOnly: !made.recording };
}

function playFile(made: Made, rec: NonNullable<Made["recording"]>, ev: Events, opts: PlayOptions) {
  let session: PlaySession | null = null;
  let dead = false;
  // > 0 when this playFile instance started (and therefore owns) the music session; 0 or
  // undefined means another session was already running and we are a guest — never stop it.
  let myMcToken: number | undefined;
  const mcStop = (fadeSec: number) => { if (myMcToken) opts.mc?.stop(fadeSec, myMcToken); };
  // The first status updates are the load, not a pause: only a stop after playing began is reported.
  let started = false;
  let musicPaused = false;
  let wrapPending: ReturnType<typeof setTimeout> | null = null;
  let lastIndex: number | null = null;
  const onState = (st: PlayState) => {
    if (dead) return;
    if (st.failed) {
      if (wrapPending) { clearTimeout(wrapPending); wrapPending = null; }
      mcStop(1);
      return ev.onError("The recording could not be played.");
    }
    if (st.ended) {
      if (wrapPending) { clearTimeout(wrapPending); wrapPending = null; }
      mcStop(5);
      return ev.onEnd();
    }
    const indexChanged = lastIndex !== null && st.index !== undefined && lastIndex !== st.index;
    if (st.playing) {
      if (wrapPending) { clearTimeout(wrapPending); wrapPending = null; }
      if (musicPaused && myMcToken) { musicPaused = false; opts.mc?.resume(); }
      started = true;
    } else if (started) {
      if (indexChanged) {
        // Index changed during pause → wrap between clips, not a real external pause.
        if (wrapPending) { clearTimeout(wrapPending); wrapPending = null; }
      } else if (!wrapPending) {
        // playing → false with same index: real external pause confirmed after 50 ms if no
        // index-change event arrives. Lock screen, AirPods, phone call.
        wrapPending = setTimeout(() => {
          if (dead) return;
          wrapPending = null;
          if (myMcToken && !musicPaused) { musicPaused = true; opts.mc?.pause(); }
        }, 50);
      }
    }
    lastIndex = st.index ?? lastIndex;
    if (started) ev.onPlaying(st.playing);
    // Looping, the second clip is the pause between rounds: the lines follow only the recording.
    if (st.progress !== undefined && st.playing && (!opts.loop || st.index === 0)) ev.onLine(lineAt(rec.starts, st.progress));
  };
  void (async () => {
    try {
      // The player picks its decoder from the extension.
      const ext = /wav/.test(rec.mime) ? "wav" : /mp4|aac|m4a/.test(rec.mime) ? "m4a" : "mp3";
      const uri = await audio.save(`create.${ext}`, new Uint8Array(rec.audio), rec.mime);
      if (dead) return;
      // Normally done at launch; if that failed, try again so this plays as background audio too.
      // If it still fails the clip plays in the foreground only; say so instead of failing silently (#153).
      await audio.configure().catch(() => ev.onWarn?.("Background playback could not be switched on, so this may stop when you leave Neville."));
      if (dead) return;
      // A loop is the recording and a pause, again and again, so the first line follows the last by the same pause as in the Player.
      const clips = opts.loop ? [uri, await audio.save(createGapName(!!opts.bell), gapClip(!!opts.bell, LOOP_GAP_MS), "audio/wav")] : [uri];
      if (dead) return;
      session = audio.open(clips, { title: made.title || "Neville", loop: opts.loop, onState });
      session.play();
      // synchronous onState(failed/ended) may have set dead=true before this point
      if (dead) return;
      // start() returns > 0 only when this caller created a new session; 0 means the Player
      // already owned the music and we are a guest.  Only stop music we actually started.
      const tok = opts.mc?.start(2) ?? 0;
      if (tok > 0) myMcToken = tok;
    } catch {
      if (!dead) { mcStop(1); ev.onError("The recording could not be played."); }
    }
  })();
  return {
    stop() {
      dead = true;
      if (wrapPending) { clearTimeout(wrapPending); wrapPending = null; }
      mcStop(1);
      session?.stop();
      session = null;
    },
    resume() {
      if (myMcToken && musicPaused) { musicPaused = false; opts.mc?.resume(); }
      session?.play();
    },
  };
}

type Synth = { speak(u: unknown): void; cancel(): void };
type Utterance = { rate: number; pitch: number; onstart: (() => void) | null; onend: (() => void) | null; onerror: ((e: { error?: string }) => void) | null };

function readAloud(lines: string[], ev: Events): () => void {
  const g = globalThis as { speechSynthesis?: Synth; SpeechSynthesisUtterance?: new (text: string) => Utterance };
  const timers: ReturnType<typeof setTimeout>[] = [];
  // No working speech engine: step through the lines on a timer instead.
  const inTime = (from: number) => {
    let at = 0;
    lines.slice(from).forEach((l, i) => {
      timers.push(setTimeout(() => ev.onLine(from + i), at));
      at += 1200 + l.length * 70;
    });
    timers.push(setTimeout(ev.onEnd, at));
  };
  const synth = g.speechSynthesis;
  const Utter = g.SpeechSynthesisUtterance;
  if (!synth || !Utter) inTime(0);
  else {
    let failed = false;
    synth.cancel();
    // All lines are queued inside the tap: mobile browsers only speak from a user gesture.
    lines.forEach((text, i) => {
      const u = new Utter(text);
      u.rate = 0.82;
      u.pitch = 0.95;
      u.onstart = () => ev.onLine(i);
      if (i === lines.length - 1) u.onend = ev.onEnd;
      u.onerror = (e) => {
        // cancel() reports these two; anything else means the engine failed. Fall back once.
        if (failed || e.error === "canceled" || e.error === "interrupted") return;
        failed = true;
        synth.cancel();
        inTime(i);
      };
      synth.speak(u);
    });
  }
  return () => {
    timers.forEach(clearTimeout);
    synth?.cancel();
  };
}
