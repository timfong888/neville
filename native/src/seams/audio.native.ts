import { File, Paths } from "expo-file-system";
import { createAudioPlayer, createAudioPlaylist, setAudioModeAsync } from "expo-audio";
import { musicPlayer } from "./music";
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
    const meta = { title: o.title, artist: ARTIST };
    const opts = { showSeekBackward: false, showSeekForward: false };
    list.setActiveForLockScreen(true, meta, opts);
    // The music is the app's one other player, never the lock screen's: only the voice puts its controls up.
    // It is the shared player's to make and remove; this session only tells it what the voice is doing.
    const bed = o.music ? musicPlayer.attach() : null;
    // Whether the music has been started (null = not yet, true/false = last intent sent to bed).
    let voice: boolean | null = null;
    // Last playlist index seen; used to detect clip-join transitions so they don't pause the music.
    let lastIndex: number | null = null;
    // Count of explicit user-initiated music pauses this session, for the music_pauses_per_session metric.
    let musicPauses = 0;
    // Settle timer: defer a playing→false event by 1.5 s before propagating to the music bed.
    // A playing→true within that window cancels the timer, so transient states at the playlist
    // wrap (queue teardown + reload) never pause the music.  Only a sustained false (real
    // external pause) fires the timer.
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    // Capture session identity at open time (opened already incremented above).
    const sessionId = opened;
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
      const ended = !o.loop && s.didJustFinish && s.currentIndex >= s.trackCount - 1;
      if (bed && !ended) {
        if (s.playing) {
          // playing→true: cancel any pending settle and resume the bed if it was not playing.
          if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
          if (voice !== true) {
            if (voice !== null) console.log("[music_voice_change]", { sessionId, playing: true });
            voice = true;
            bed.voice(true);
          }
        } else if (voice === true && !settleTimer) {
          // playing→false: don't pause immediately — start a 1.5 s settle timer.
          // If playing→true arrives before it fires (wrap, clip join) the timer is cancelled above
          // and the bed keeps playing.  Only a sustained false (real external pause) fires the timer.
          settleTimer = setTimeout(() => {
            settleTimer = null;
            if (voice !== null) console.log("[music_voice_change]", { sessionId, playing: false });
            voice = false;
            bed.voice(false);
          }, 1500);
        }
      }
      lastIndex = s.currentIndex;
      const progress = s.duration > 0 && Number.isFinite(s.currentTime) ? Math.min(1, s.currentTime / s.duration) : undefined;
      // The recording is over: fade the music over 5 s instead of cutting it off immediately.
      if (ended) bed?.fade(5);
      o.onState({ playing: s.playing, index: s.currentIndex, ended, progress });
    });
    const guard = () => {
      if (loaded || watch) return;
      watch = setTimeout(() => {
        // Cleared so a second Play on the same session is watched again.
        watch = null;
        if (!open || loaded) return;
        // Paused first, so a clip that loads late cannot start after the failure was reported.
        try {
          list.pause();
        } catch {}
        bed?.close();
        o.onState({ playing: false, index: list.currentIndex, ended: false, failed: true });
      }, LOAD_TIMEOUT_MS);
    };
    const session: PlaySession = {
      play() {
        if (!open) return;
        list.play();
        if (bed) {
          if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
          // AT-2: fade in — 2 s on initial start, 400 ms on resume after user Pause.
          const fadeSec = voice === null ? 2 : 0.4;
          const event = voice === null ? "[music_start]" : "[music_restart]";
          console.log(event, { sessionId });
          voice = true;
          bed.softVoice(true, fadeSec);
        }
        guard();
      },
      pause() {
        if (!open) return;
        list.pause();
        if (bed) {
          if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
          // AT-2: fade out 400 ms on user Pause.
          console.log("[music_pause]", { sessionId });
          musicPauses++;
          voice = false;
          bed.softVoice(false, 0.4);
        }
      },
      stop() {
        if (!open) return;
        open = false;
        if (current === end) current = null;
        if (watch) clearTimeout(watch);
        if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
        sub.remove();
        try {
          list.pause();
          list.clearLockScreenControls();
          list.destroy();
        } catch {}
        // AT-4: 1 s fade on Stop (natural end already fades 5 s via bed.fade(5) above).
        // AT-6: log the music-pause count once per session.
        if (bed) {
          console.log("[music_stop]", { sessionId });
          if (o.music) console.log("[music_pauses_per_session]", { sessionId, count: musicPauses });
          bed.fade(1);
        }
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
