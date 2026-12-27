import { File, Paths } from "expo-file-system";
import { createAudioPlayer, createAudioPlaylist, setAudioModeAsync } from "expo-audio";
import type { AudioSeam, PlaySession } from "./types";
import { READ_ALONG_TICK_MS } from "@/lib/audio";

const ARTIST = "Neville";
/** How long a local clip may take to load before the session is reported as failed. */
const LOAD_TIMEOUT_MS = 8000;

// expo-audio, as proved in the spike (#85): background playback and lock-screen
// controls need `doNotMix`, and the playlist sequences clips natively.
// `setAudioModeAsync` sets the whole mode, so this is the only place that calls it (#153).
export const AUDIO_MODE = { playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: "doNotMix" } as const;
let configured: Promise<void> | null = null;

// Ends the open session. One at a time: a new session ends the one before it.
let current: (() => void) | null = null;
let opened = 0;

export const audio: AudioSeam = {
  opened: () => opened,
  // Once per launch; a failure is not remembered, so the next call tries again.
  configure() {
    configured ??= setAudioModeAsync(AUDIO_MODE).catch((e) => {
      configured = null;
      throw e;
    });
    return configured;
  },
  async save(name, bytes) {
    const f = new File(Paths.cache, name);
    if (f.exists) f.delete();
    f.create();
    f.write(bytes);
    return f.uri;
  },
  // A recording on the phone is a file that stays readable while the Player is open, so no copy is made.
  async keep(_name, src) {
    return src;
  },
  async duration(src) {
    const p = createAudioPlayer(src);
    try {
      for (let i = 0; i < 40 && !p.isLoaded; i++) await new Promise((r) => setTimeout(r, 50));
      return Number.isFinite(p.duration) ? p.duration : 0;
    } catch {
      return 0;
    } finally {
      p.remove();
    }
  },
  open(srcs, o) {
    opened++;
    current?.();
    const list = createAudioPlaylist({ sources: srcs, loop: o.loop ? "all" : "none", updateInterval: READ_ALONG_TICK_MS });
    // Set again by `requeue`, which replaces what follows the current clip.
    let looping = Boolean(o.loop);
    const meta = { title: o.title, artist: ARTIST };
    const opts = { showSeekBackward: false, showSeekForward: false };
    list.setActiveForLockScreen(true, meta, opts);
    // Now Playing is only taken up once the audio session is running, which is after Play. Say it again then.
    let announced = false;
    // The playlist status has no error field. A clip that cannot be loaded or decoded
    // never reports isLoaded, so a session that has not loaded this long after Play has failed.
    let open = true;
    let loaded = false;
    let watch: ReturnType<typeof setTimeout> | null = null;
    const sub = list.addListener("playlistStatusUpdate", (s) => {
      if (s.isLoaded || s.playing) loaded = true;
      if (s.playing && !announced && open) {
        announced = true;
        try {
          list.setActiveForLockScreen(true, meta, opts);
        } catch {}
      }
      const ended = !looping && s.didJustFinish && s.currentIndex >= s.trackCount - 1;
      const progress = s.duration > 0 && Number.isFinite(s.currentTime) ? Math.min(1, s.currentTime / s.duration) : undefined;
      // Issue 399: expo-audio emits {didJustFinish:true, playing:false} on the last clip of a
      // looping playlist before the index resets. This is a wrap, not a user pause.
      const loopWrap = !s.playing && looping && Boolean(s.didJustFinish) ? true : undefined;
      o.onState({ playing: s.playing, index: s.currentIndex, ended, progress, loopWrap });
    });
    const guard = () => {
      if (loaded || watch) return;
      watch = setTimeout(() => {
        watch = null;
        if (!open || loaded) return;
        try { list.pause(); } catch {}
        o.onState({ playing: false, index: list.currentIndex, ended: false, failed: true });
      }, LOAD_TIMEOUT_MS);
    };
    const session: PlaySession = {
      play() {
        if (!open) return;
        list.play();
        guard();
      },
      pause() {
        if (!open) return;
        list.pause();
      },
      updateTitle(title: string) {
        if (!open) return;
        meta.title = title;
        try { list.setActiveForLockScreen(true, meta, opts); } catch {}
      },
      requeue(plan, loop) {
        if (!open) return;
        const at = list.currentIndex;
        const upcoming = plan(at);
        if (!upcoming) return;
        if (list.currentIndex !== at) return;
        // Re-check currentIndex before each removal: the native engine runs on its own thread
        // and can advance past a track between our read of `at` and the removal loop.
        // Abort (don't append new clips) if the engine moves so stale clips never precede new ones.
        for (let i = list.trackCount - 1; i > at; i--) {
          if (i === list.currentIndex) return;
          list.remove(i);
        }
        // Re-check after all removals: the engine may have advanced from `at` during the loop
        // without ever landing exactly on a checked index. Appending after a concurrent advance
        // creates a double-gap or stale-then-new sequence.
        if (list.currentIndex !== at) return;
        // Only update looping after all guards pass: if any early return above fires, the queue
        // was not modified and the flag must stay consistent with the unchanged queue state.
        looping = loop;
        for (const src of upcoming) list.add(src);
        // Set loop after all clip mutations: some native queue implementations reset loop
        // mode when tracks are removed or added, so setting it last ensures it takes effect.
        list.loop = loop ? "all" : "none";
        return true;
      },
      stop() {
        if (!open) return;
        open = false;
        if (current === end) current = null;
        if (watch) clearTimeout(watch);
        sub.remove();
        try {
          list.pause();
          list.clearLockScreenControls();
          list.destroy();
        } catch {}
      },
    };
    const end = () => {
      if (open) o.onState({ playing: false, index: list.currentIndex, ended: true, replaced: true });
      session.stop();
    };
    current = end;
    return session;
  },
};
