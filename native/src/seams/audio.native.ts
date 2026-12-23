import { File, Paths } from "expo-file-system";
import { createAudioPlayer, createAudioPlaylist, setAudioModeAsync } from "expo-audio";
import type { AudioSeam, PlaySession } from "./types";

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
    const list = createAudioPlaylist({ sources: srcs, loop: o.loop ? "all" : "none", updateInterval: 500 });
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
      requeue(plan, loop): boolean | null {
        if (!open) return null;
        const at = list.currentIndex;
        const upcoming = plan(at);
        if (!upcoming) return null;
        // Abort if the native engine advanced between the snapshot and the removal loop.
        // looping/list.loop must not be mutated before this guard: a spurious abort would leave
        // the loop flag inconsistent with the actual queue.
        if (list.currentIndex !== at) return null;
        looping = loop;
        list.loop = "none";
        // Second abort: the native playlist runs on a separate thread, so currentIndex can
        // advance at any point — including between synchronous JS statements. Single-threaded
        // JS cannot interleave here, but the underlying native engine can. This guard ensures
        // the removal loop targets a still-valid snapshot.
        if (list.currentIndex !== at) return null;
        // Remove clips after the current one (backward to avoid index shifts).
        for (let i = list.trackCount - 1; i > at; i--) list.remove(i);
        for (const src of upcoming) list.add(src);
        if (!loop) return false;
        // For looping: remove the old prefix clips so the native engine loops only over the new
        // clips starting from the current recording, without wrapping back to old recordings.
        // Always remove index 0: each removal shifts subsequent clips down by one, so after
        // removing `at` clips the current clip is at index 0.
        for (let i = at; i > 0; i--) {
          // After removing `at - i` prefix clips, currentIndex should be `i`.
          if (list.currentIndex !== i) return false; // engine advanced; fall back to buffer mode
          list.remove(0);
        }
        list.loop = "all";
        looping = true;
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
