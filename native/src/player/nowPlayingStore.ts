// The one controller for the app, and the Library loop's job. They live outside any screen.
import { useSyncExternalStore } from "react";
import { audio } from "../seams/audio";
import { library } from "../seams/library";
import { musicPlayer } from "../seams/music";
import { bellNow, onBellChange } from "./bellStore";
import { libraryRecordings } from "./copies";
import { MUSIC_ENABLED } from "./musicStore";
import { onLibraryChange } from "./libraryChange";
import { makeNowPlaying } from "./nowPlaying";
import type { PlayJob } from "./nowPlaying";
import { makePlayAll } from "./playAll";
import { streakStore } from "./streakStore";
import { wireStreakSub } from "./midnightStreak";

export const nowPlaying = makeNowPlaying(audio, musicPlayer, {
  // When a Library loop ends, its blob URLs are released. Reset playAll's memoised Prepared
  // so the next start rebuilds with fresh URLs rather than replaying revoked ones (#159 P1).
  // Called synchronously before set(patch) fires subscribers, so gen is already incremented
  // by the time any in-flight keep() callback checks gone() — fixing the P2 as well.
  onLoopRelease: () => playAll.reset(),
});
export const playAll = makePlayAll({ save: (n, b, m) => audio.save(n, b, m), load: (gone) => libraryRecordings(gone), bell: bellNow, duration: (src) => audio.duration(src), music: MUSIC_ENABLED });
// The gap clip carries the bell or not, so a changed choice makes the copies again (#177).
onBellChange(() => playAll.reset());
// A recording may be deleted or replaced under what plays. Rebuild and continue instead of stopping (#237).
// A rename keeps the recording, so playback goes on and only the title follows (#728).
library.subscribe((change) => onLibraryChange(change, nowPlaying, playAll));

// Watchdog: if position does not advance for 10 s while playing, rebuild the queue once (#237).
// A second stall after the rebuild stops everything and shows a note.
const WATCHDOG_MS = 10_000;
let watchdogTimer: ReturnType<typeof setTimeout> | null = null;
let watchdogKey = "";
let watchdogRebuilt = false;
// True while a watchdog rebuild is in flight, so the idle→playing transition does not reset watchdogRebuilt.
let isWatchdogRebuilding = false;

const clearWatchdog = () => {
  if (watchdogTimer) { clearTimeout(watchdogTimer); watchdogTimer = null; }
};
const armWatchdog = () => {
  clearWatchdog();
  watchdogTimer = setTimeout(async () => {
    watchdogTimer = null;
    const { id, status, itemId, loop } = nowPlaying.state();
    if (id !== "all" || status !== "playing") return;
    if (!loop) { nowPlaying.stop(); return; } // off mode plays once: stop on stall rather than rebuild with loop: true (#757)
    if (watchdogRebuilt) {
      console.warn("[playlist_stall]", { reason: "rebuild_failed" });
      const stopJob: PlayJob = { id: "all", title: "Neville", route: "/library", empty: "Playback stopped. The playlist did not advance.", prepare: async () => null };
      await nowPlaying.play(stopJob);
    } else {
      watchdogRebuilt = true;
      console.warn("[playlist_stall]", { reason: "no_progress" });
      isWatchdogRebuilding = true;
      playAll.reset();
      await nowPlaying.play(playAll.jobFrom(itemId || null));
      isWatchdogRebuilding = false;
    }
  }, WATCHDOG_MS);
};

nowPlaying.subscribe(() => {
  const { id, status, index, progress } = nowPlaying.state();
  if (id === "all" && status === "playing") {
    const key = `${index}:${Math.round((progress ?? 0) * 1000)}`;
    if (key !== watchdogKey) {
      watchdogKey = key;
      armWatchdog();
    }
  } else {
    clearWatchdog();
    watchdogKey = "";
    if (!isWatchdogRebuilding) watchdogRebuilt = false;
  }
});

// Record a listen whenever a new item starts playing: covers initial play, resume,
// and Play All track advances — including sessions that cross local midnight (#740).
// Intentionally not stored — app singleton, never torn down.
wireStreakSub({
  subscribe: nowPlaying.subscribe,
  state: nowPlaying.state,
  recordListen: (now) => streakStore.recordListen(now),
});

export const useNowPlaying = () => useSyncExternalStore(nowPlaying.subscribe, nowPlaying.state);
