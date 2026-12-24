// Syncs every recording with audio to the paired Apple Watch (#691).
// Runs at launch, when the watch's state changes, when a transfer finishes,
// when the app returns to the foreground, whenever the library changes, and on "Sync now".
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { getWatchState, onWatchStateChange, sendFileToWatch, sendUserInfoToWatch, type WatchState } from "watch-connectivity";
import { library } from "./seams/library";
import { kv } from "./seams/kv";
import { allForWatch, blockedBy, describe, fileNameOf, resultFor, shouldRetry, type SyncOutcome, type SyncSummary } from "./watchSyncCore";
import { DUCK_GAIN, musicGain } from "@/lib/music";
import { homeLoop, LOOP_KEY } from "./player/loop";
import { MUSIC_KEY, MUSIC_VOLUME_KEY, parseMusic, parseVolume } from "./player/music";
import { applyOrder, readOrder } from "./player/playlistOrder";
import { parseSessionMode, parseSessionTarget, SESSION_MODE_KEY, SESSION_TARGET_KEY } from "./player/sessionStore";
import { subscribeWatchSettings } from "./player/watchSettingsEvents";
import { watchMusicFile } from "./player/watchMusicFile";

/** id → filename: persisted so a re-launch does not re-queue already-delivered files. */
const KEY_DELIVERED = "watch.delivered";
/** id → filename for transfers queued but not yet confirmed by the watch. */
const KEY_QUEUED = "watch.queued";
/** Filenames that may not have been enqueued (session deactivated); retried at the start of the next cycle. */
const KEY_PENDING_REMOVALS = "watch.pendingRemovals";
/** Milliseconds-since-epoch timestamp of the last completed sync. */
const KEY_LAST_SYNCED = "watch.lastSynced";
/** Most recent failure description, cleared after a clean sync. */
const KEY_FAILURE_REASON = "watch.failureReason";
const KEY_MUSIC_DELIVERED = "watch.musicDelivered";

/** WCSession activation finishes well under a second; the later tries cover a watch that wakes up slowly. */
const RETRY_MS = [1000, 3000, 8000, 20000, 45000];

const DEFAULT_SUMMARY: SyncSummary = { synced: 0, total: 0, lastSynced: null, failureReason: null };

type View = { outcome: SyncOutcome | null; state: WatchState; text: string; summary: SyncSummary; syncing: boolean };
let view: View = { outcome: null, state: getWatchState(), text: describe(null, getWatchState()), summary: DEFAULT_SUMMARY, syncing: false };
const listeners = new Set<(v: View) => void>();
const publish = (outcome: SyncOutcome | null, state = getWatchState(), summary = view.summary) => {
  view = { outcome, state, text: describe(outcome, state), summary, syncing: false };
  listeners.forEach((fn) => fn(view));
};

/** `id:filename` pairs that failed in this process. Keyed by both so a re-recording clears suppression. */
const failed = new Set<string>();

// The bridge replays a bounded history on every event.
let musicHistory: string[] | null = null;
let musicTrackedFile: string | null = null;
let musicQueued = false;
let musicRetryUsed = false;
let musicFailure: string | null = null;

// In-flight guard: coalesces concurrent syncToWatch calls so each file is transferred at most once
// per sync cycle. Multiple entry points fire within the same event loop turn without this flag.
let _inFlight = false;
// A forced call that arrived while _inFlight was true; drained once the current attempt settles.
let _pendingForce = false;
// A non-forced call (e.g. a state-change callback mid-loop) coalesced into a follow-up cycle.
let _pendingNonForced = false;
// Resend after each launch, and whenever the paired app becomes available again.
let sentSettings: string | null = null;

/** One sync cycle. Syncs every recording with audio, sends removals, publishes summary. */
export async function syncToWatch(force = false): Promise<SyncOutcome> {
  if (_inFlight) {
    if (force) _pendingForce = true;
    else _pendingNonForced = true;
    return view.outcome ?? { kind: "nothing" };
  }
  _inFlight = true;
  view = { ...view, syncing: true };
  listeners.forEach((fn) => fn(view));
  try {
    const state = getWatchState();
    const blocked = blockedBy(state);
    if (blocked) return (publish(blocked, state), blocked);

    // Retry removals from a previous cycle; keep entries the bridge could not enqueue
    // (session deactivated between JS snapshot and native call) so they retry next cycle.
    const rawPR = await kv.get(KEY_PENDING_REMOVALS);
    const loaded: string[] = rawPR ? (JSON.parse(rawPR) as string[]) : [];
    const pendingRemovals: string[] = loaded.filter((fname) => !sendUserInfoToWatch({ removeFile: fname }));

    const lib = await library.load();
    const all = allForWatch(lib);
    const currentIds = new Set(all.map((m) => m.id));

    const [order, loop, modeValue, targetValue, musicValue, volumeValue] = await Promise.all([
      readOrder(kv), kv.get(LOOP_KEY), kv.get(SESSION_MODE_KEY), kv.get(SESSION_TARGET_KEY),
      kv.get(MUSIC_KEY), kv.get(MUSIC_VOLUME_KEY),
    ]);
    const mode = parseSessionMode(modeValue);
    const choice = parseMusic(musicValue);
    const musicFile = choice === "none" ? null : `watch-music-${choice}.mp3`;
    const uris = new Map<string, string>();
    for (const m of all) {
      const uri = await library.audioUri(m.id);
      if (uri) uris.set(m.id, uri);
    }
    const playlist = applyOrder(all, order).flatMap((m) => {
      const uri = uris.get(m.id);
      return uri ? [fileNameOf(uri)] : [];
    });
    const settings = JSON.stringify({
      loop: homeLoop(loop), sessionMode: mode, sessionTarget: parseSessionTarget(targetValue, mode),
      musicFile, musicGain: musicGain(parseVolume(volumeValue)) * DUCK_GAIN, playlist,
    });
    if ((force || settings !== sentSettings) && sendUserInfoToWatch({ watchSettings: settings })) {
      sentSettings = settings;
    }

    if (choice !== "none" && musicFile) {
      const history = state.finished.map((entry) => JSON.stringify(entry));
      const changedFile = musicTrackedFile !== musicFile;
      let overlap = Math.min(musicHistory?.length ?? 0, history.length);
      while (overlap > 0 && !musicHistory!.slice(-overlap).every((entry, i) => entry === history[i])) overlap--;
      const result = resultFor(changedFile || musicHistory === null ? state.finished : state.finished.slice(overlap), musicFile);
      musicHistory = history;
      if (changedFile) {
        musicTrackedFile = musicFile;
        musicQueued = false;
        musicRetryUsed = false;
        musicFailure = null;
      }
      if (force) musicRetryUsed = false;
      let delivered = await kv.get(KEY_MUSIC_DELIVERED);
      const pending = state.pendingFiles.includes(musicFile);
      if (result?.ok && !pending) {
        musicQueued = false;
        musicRetryUsed = false;
        musicFailure = null;
        delivered = musicFile;
        await kv.set(KEY_MUSIC_DELIVERED, musicFile);
      } else if (result && !result.ok && !pending) {
        musicQueued = false;
        musicFailure = `Music failed${result.error ? ` (${result.error})` : ""}`;
        if (delivered === musicFile) {
          delivered = null;
          await kv.remove(KEY_MUSIC_DELIVERED);
        }
      }
      if ((force || delivered !== musicFile) && !pending && !musicQueued && (!musicFailure || force || !musicRetryUsed)) {
        if (musicFailure && !force) musicRetryUsed = true;
        try {
          const uri = await watchMusicFile(choice);
          if (sendFileToWatch(uri, { kind: "music" })) musicQueued = true;
          else musicFailure = "Music could not be queued";
        } catch (error) {
          musicFailure = `Music asset could not be prepared${error instanceof Error ? ` (${error.message})` : ""}`;
        }
      }
    } else {
      musicTrackedFile = null;
      musicHistory = null;
      musicQueued = false;
      musicRetryUsed = false;
      musicFailure = null;
    }

    // Load persisted delivered map: recording id → file basename on the watch.
    const rawDelivered = await kv.get(KEY_DELIVERED);
    const deliveredMap: Record<string, string> = rawDelivered
      ? (JSON.parse(rawDelivered) as Record<string, string>)
      : {};

    // Load queued map: id → filename for in-flight transfers not yet confirmed.
    const rawQueued = await kv.get(KEY_QUEUED);
    const queuedMap: Record<string, string> = rawQueued
      ? (JSON.parse(rawQueued) as Record<string, string>)
      : {};

    // Send removals for IDs that have left the library (runs even when library is empty).
    for (const id of Object.keys(deliveredMap)) {
      if (!currentIds.has(id)) {
        pendingRemovals.push(deliveredMap[id]);
        sendUserInfoToWatch({ removeFile: deliveredMap[id] });
        delete deliveredMap[id];
      }
    }
    for (const id of Object.keys(queuedMap)) {
      if (!currentIds.has(id)) {
        pendingRemovals.push(queuedMap[id]);
        sendUserInfoToWatch({ removeFile: queuedMap[id] });
        delete queuedMap[id];
      }
    }

    if (all.length === 0) {
      await kv.set(KEY_DELIVERED, JSON.stringify(deliveredMap));
      await kv.set(KEY_QUEUED, JSON.stringify(queuedMap));
      await kv.set(KEY_PENDING_REMOVALS, JSON.stringify(pendingRemovals));
      const now = Date.now();
      await kv.set(KEY_LAST_SYNCED, String(now));
      if (musicFailure) await kv.set(KEY_FAILURE_REASON, musicFailure);
      else await kv.remove(KEY_FAILURE_REASON);
      const summary: SyncSummary = { synced: 0, total: 0, lastSynced: now, failureReason: musicFailure };
      publish({ kind: "nothing" }, state, summary);
      return { kind: "nothing" };
    }

    let lastOutcome: SyncOutcome = { kind: "nothing" };
    let newFailureReason: string | null = musicFailure;

    for (const m of all) {
      const uri = uris.get(m.id);
      if (!uri) continue;
      const file = fileNameOf(uri);
      const failKey = `${m.id}:${file}`;

      if (force) failed.delete(failKey);

      // Re-record detection: same id, new filename → remove old file from watch.
      const prevDeliveredFile = deliveredMap[m.id];
      if (prevDeliveredFile !== undefined && prevDeliveredFile !== file) {
        pendingRemovals.push(prevDeliveredFile);
        sendUserInfoToWatch({ removeFile: prevDeliveredFile });
        delete deliveredMap[m.id];
      }
      const prevQueuedFile = queuedMap[m.id];
      if (prevQueuedFile !== undefined && prevQueuedFile !== file) {
        pendingRemovals.push(prevQueuedFile);
        sendUserInfoToWatch({ removeFile: prevQueuedFile });
        delete queuedMap[m.id];
      }

      const result = resultFor(state.finished, file);
      // Only confirm delivery from result.ok, never from a successful queue call.
      if (result?.ok) {
        deliveredMap[m.id] = file;
        delete queuedMap[m.id];
      }
      // Revoke if the watch couldn't keep the file
      if (result && !result.ok && deliveredMap[m.id] === file) delete deliveredMap[m.id];

      let outcome: SyncOutcome;
      if (state.pendingFiles.includes(file)) {
        outcome = { kind: "sending", title: m.title };
      } else if (!force && deliveredMap[m.id] === file) {
        outcome = { kind: "delivered", title: m.title };
      } else if (!force && (failed.has(failKey) || (result && !result.ok))) {
        outcome = { kind: "failed", title: m.title, error: result?.error };
        if (!newFailureReason) newFailureReason = `"${m.title}" failed${result?.error ? ` (${result.error})` : ""}`;
        failed.add(failKey);
      } else if (sendFileToWatch(uri, { id: m.id, title: m.title })) {
        // Queued successfully — NOT added to deliveredMap until result.ok arrives.
        queuedMap[m.id] = file;
        outcome = { kind: "sending", title: m.title };
      } else {
        outcome = { kind: "failed", title: m.title };
        if (!newFailureReason) newFailureReason = `"${m.title}" could not be queued`;
        failed.add(failKey);
      }
      lastOutcome = outcome;
    }

    await kv.set(KEY_DELIVERED, JSON.stringify(deliveredMap));
    await kv.set(KEY_QUEUED, JSON.stringify(queuedMap));
    await kv.set(KEY_PENDING_REMOVALS, JSON.stringify(pendingRemovals));
    const now = Date.now();
    await kv.set(KEY_LAST_SYNCED, String(now));
    if (newFailureReason) await kv.set(KEY_FAILURE_REASON, newFailureReason);
    else await kv.remove(KEY_FAILURE_REASON);

    const syncedCount = Object.keys(deliveredMap).filter((id) => currentIds.has(id)).length;
    const summary: SyncSummary = {
      synced: syncedCount,
      total: all.length,
      lastSynced: now,
      failureReason: newFailureReason,
    };

    publish(lastOutcome, state, summary);
    return lastOutcome;
  } finally {
    _inFlight = false;
    // Reset syncing if publish wasn't reached (e.g. exception before final publish).
    if (view.syncing) {
      view = { ...view, syncing: false };
      listeners.forEach((fn) => fn(view));
    }
    if (_pendingForce) {
      _pendingForce = false;
      _pendingNonForced = false; // force subsumes non-forced
      void syncToWatch(true).catch(() => {});
    } else if (_pendingNonForced) {
      _pendingNonForced = false;
      void syncToWatch(false).catch(() => {});
    }
  }
}

/** Resets the in-flight guard and all per-process state. Call in test `beforeEach` only. */
export function _resetInflight(): void {
  _inFlight = false;
  _pendingForce = false;
  _pendingNonForced = false;
  sentSettings = null;
  failed.clear();
  musicHistory = null;
  musicTrackedFile = null;
  musicQueued = false;
  musicRetryUsed = false;
  musicFailure = null;
  view = { outcome: null, state: getWatchState(), text: describe(null, getWatchState()), summary: DEFAULT_SUMMARY, syncing: false };
}

let started = false;
/** Call once at launch. Safe to call again; later calls do nothing. */
export function startWatchSync(): void {
  if (started) return;
  started = true;
  if (!getWatchState().supported) return publish({ kind: "unsupported" });
  const run = () => void syncToWatch().catch(() => {});
  const attempt = (i: number): void => {
    syncToWatch()
      .then((o) => {
        if (shouldRetry(o) && i < RETRY_MS.length) setTimeout(() => attempt(i + 1), RETRY_MS[i]);
      })
      .catch(() => {});
  };
  attempt(0);
  let previousState = getWatchState();
  onWatchStateChange((state) => {
    const wasAvailable = previousState.paired && previousState.installed;
    const isAvailable = state.paired && state.installed;
    if (state.paired !== previousState.paired || state.installed !== previousState.installed) sentSettings = null;
    previousState = state;
    if (isAvailable && !wasAvailable) void syncToWatch(true).catch(() => {});
    else run();
  });
  AppState.addEventListener("change", (s) => {
    if (s === "active") run();
  });
  library.subscribe(run);
  subscribeWatchSettings(run);
}

/** The Settings row: sync summary and a way to run sync again. */
export function useWatchSync(): View & { syncNow: () => void } {
  const [v, setV] = useState(view);
  useEffect(() => {
    listeners.add(setV);
    setV(view);
    return () => void listeners.delete(setV);
  }, []);
  return { ...v, syncNow: () => void syncToWatch(true).catch(() => {}) };
}
