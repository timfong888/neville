// The one controller for the app, and the Library loop's job. They live outside any screen.
import { useSyncExternalStore } from "react";
import { audio } from "../seams/audio";
import { library } from "../seams/library";
import { musicPlayer } from "../seams/music";
import { bellNow, onBellChange } from "./bellStore";
import { libraryRecordings } from "./copies";
import { MUSIC_ENABLED } from "./musicStore";
import { makeNowPlaying } from "./nowPlaying";
import type { PlayJob } from "./nowPlaying";
import { makePlayAll } from "./playAll";

export const nowPlaying = makeNowPlaying(audio, musicPlayer);
export const playAll = makePlayAll({ save: (n, b, m) => audio.save(n, b, m), load: (gone) => libraryRecordings(gone), bell: bellNow, duration: (src) => audio.duration(src), music: MUSIC_ENABLED });
// The gap clip carries the bell or not, so a changed choice makes the copies again (#177).
onBellChange(() => playAll.reset());
// A recording may be deleted or replaced under what plays. Rebuild and continue instead of stopping (#237).
// Set this flag before a title-only save to prevent stopping single-item playback (#728).
let _titleOnly = false;
// Returns a cancel fn that clears the flag; call it in a catch/finally if the save rejects
// before the library subscriber fires (which would otherwise consume the flag itself). (#728-F3)
export const markTitleOnlyChange = (): (() => void) => {
  _titleOnly = true;
  return () => { _titleOnly = false; };
};
library.subscribe(() => {
  const isTitleOnly = _titleOnly;
  _titleOnly = false;
  const { id, status, itemId } = nowPlaying.state();
  // Title-only renames must not rebuild the playlist or stop single-item playback (#728-F1).
  if (!isTitleOnly) playAll.reset();
  if (id === "all" && status === "playing" && !isTitleOnly) {
    void nowPlaying.play(playAll.jobFrom(itemId || null));
  } else if (id === "all" && status === "stopped-mid" && !isTitleOnly) {
    nowPlaying.stop();
  } else if (id !== "all" && !isTitleOnly) {
    nowPlaying.stop();
  }
});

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
    const { id, status, itemId } = nowPlaying.state();
    if (id !== "all" || status !== "playing") return;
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

export const useNowPlaying = () => useSyncExternalStore(nowPlaying.subscribe, nowPlaying.state);
