// Syncs every recording with audio to the paired Apple Watch (#691).
// Runs at launch, when the watch's state changes, when a transfer finishes,
// when the app returns to the foreground, whenever the library changes, and on "Sync now".
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { getWatchState, onWatchStateChange, sendFileToWatch, sendUserInfoToWatch, takeWatchMusicChoices, type WatchState } from "watch-connectivity";
import { library } from "./seams/library";
import { kv } from "./seams/kv";
import { allForWatch, blockedBy, describe, fileNameOf, resultFor, shouldRetry, type SyncOutcome, type SyncSummary } from "./watchSyncCore";
import { DUCK_GAIN, MUSIC_TRACKS, musicGain } from "@/lib/music";
import { homeLoop, LOOP_KEY } from "./player/loop";
import { parseMusic } from "./player/music";
import { applyOrder, readOrder } from "./player/playlistOrder";
import { DEFAULT_SESSION_MODE, parseSessionTarget, SESSION_TARGET_KEY } from "./player/sessionStore";
import { subscribeWatchSettings } from "./player/watchSettingsEvents";
import { watchMusicFile } from "./player/watchMusicFile";
import { MUSIC_ENABLED, musicStore } from "./player/musicStore";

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
type MusicTransfer = { queued: boolean; retryUsed: boolean; failure: string | null };
const musicTransfers = new Map<string, MusicTransfer>();
let musicRetryTimer: ReturnType<typeof setTimeout> | null = null;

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

    const [order, loop, targetValue, music] = await Promise.all([
      readOrder(kv), kv.get(LOOP_KEY), kv.get(SESSION_TARGET_KEY),
      musicStore.read(),
    ]);
    // As on the phone, a session length stored by an older build is not sent (#916).
    const mode = DEFAULT_SESSION_MODE;
    const choice = music.choice;
    const musicFile = choice === "none" ? null : `watch-music-${choice}.mp3`;
    const musicOptions = MUSIC_ENABLED ? [
      { id: "none", title: "Off", file: null },
      ...MUSIC_TRACKS.map(({ id, title }) => ({ id, title, file: `watch-music-${id}.mp3` })),
    ] : [];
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
      musicFile, musicOptions, musicGain: MUSIC_ENABLED ? musicGain(music.volume) * DUCK_GAIN : 0, playlist,
    });
    if ((force || settings !== sentSettings) && sendUserInfoToWatch({ watchSettings: settings })) {
      sentSettings = settings;
    }

    const history = state.finished.map((entry) => JSON.stringify(entry));
    let overlap = Math.min(musicHistory?.length ?? 0, history.length);
    while (overlap > 0 && !musicHistory!.slice(-overlap).every((entry, i) => entry === history[i])) overlap--;
    const newResults = musicHistory === null ? state.finished : state.finished.slice(overlap);
    musicHistory = history;
    const rawMusicDelivered = await kv.get(KEY_MUSIC_DELIVERED);
    // Older versions stored a single filename rather than a set of delivered files.
    const deliveredMusic: string[] = rawMusicDelivered?.startsWith("[")
      ? JSON.parse(rawMusicDelivered) as string[]
      : rawMusicDelivered ? [rawMusicDelivered] : [];
    const deliveredSet = new Set(deliveredMusic);
    let deliveredChanged = false;
    for (const track of MUSIC_ENABLED ? MUSIC_TRACKS : []) {
      const file = `watch-music-${track.id}.mp3`;
      let transfer = musicTransfers.get(file);
      if (!transfer) {
        transfer = { queued: false, retryUsed: false, failure: null };
        musicTransfers.set(file, transfer);
      }
      if (force) transfer.retryUsed = false;
      const pending = state.pendingFiles.includes(file);
      const result = resultFor(newResults, file);
      if (result?.ok && !pending) {
        transfer.queued = false;
        transfer.retryUsed = false;
        transfer.failure = null;
        if (!deliveredSet.has(file)) { deliveredSet.add(file); deliveredChanged = true; }
      } else if (result && !result.ok && !pending) {
        transfer.queued = false;
        transfer.failure = `Music failed${result.error ? ` (${result.error})` : ""}`;
        if (deliveredSet.delete(file)) deliveredChanged = true;
      }
      if ((force || !deliveredSet.has(file)) && !pending && !transfer.queued && (!transfer.failure || force || !transfer.retryUsed)) {
        if (transfer.failure && !force) transfer.retryUsed = true;
        try {
          const uri = await watchMusicFile(track.id);
          if (sendFileToWatch(uri, { kind: "music" })) transfer.queued = true;
          else transfer.failure = "Music could not be queued";
        } catch (error) {
          transfer.failure = `Music asset could not be prepared${error instanceof Error ? ` (${error.message})` : ""}`;
        }
        if (transfer.failure && !transfer.queued && !transfer.retryUsed && musicRetryTimer === null) {
          musicRetryTimer = setTimeout(() => {
            musicRetryTimer = null;
            void syncToWatch().catch(() => {});
          }, RETRY_MS[0]);
        }
      }
    }
    if (deliveredChanged) await kv.set(KEY_MUSIC_DELIVERED, JSON.stringify([...deliveredSet]));
    const musicFailure = [...musicTransfers.values()].find((transfer) => transfer.failure)?.failure ?? null;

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
  musicTransfers.clear();
  clearTimeout(musicRetryTimer ?? undefined);
  musicRetryTimer = null;
  view = { outcome: null, state: getWatchState(), text: describe(null, getWatchState()), summary: DEFAULT_SUMMARY, syncing: false };
}

let started = false;
/** Call once at launch. Safe to call again; later calls do nothing. */
export function startWatchSync(): void {
  if (started) return;
  started = true;
  if (!getWatchState().supported) return publish({ kind: "unsupported" });
  let applyingChoices = Promise.resolve();
  const run = () => {
    const choices = takeWatchMusicChoices();
    if (choices.length) {
      applyingChoices = applyingChoices.then(async () => {
        for (const choice of choices) {
          if (MUSIC_ENABLED && (choice === "none" || MUSIC_TRACKS.some((track) => track.id === choice))) {
            await musicStore.write({ choice: parseMusic(choice) });
          }
        }
      });
    }
    void applyingChoices.then(() => syncToWatch()).catch(() => {});
  };
  const attempt = (i: number): void => {
    applyingChoices.then(() => syncToWatch())
      .then((o) => {
        if (shouldRetry(o) && i < RETRY_MS.length) setTimeout(() => attempt(i + 1), RETRY_MS[i]);
      })
      .catch(() => {});
  };
  run();
  attempt(0);
  let previousState = getWatchState();
  onWatchStateChange((state) => {
    const wasAvailable = previousState.paired && previousState.installed;
    const isAvailable = state.paired && state.installed;
    if (state.paired !== previousState.paired || state.installed !== previousState.installed) sentSettings = null;
    previousState = state;
    run();
    if (isAvailable && !wasAvailable) void applyingChoices.then(() => syncToWatch(true)).catch(() => {});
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
