// Syncs every recording with audio to the paired Apple Watch (#691).
// Runs at launch, when the watch's state changes, when a transfer finishes,
// when the app returns to the foreground, whenever the library changes, and on "Sync now".
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { getWatchState, onWatchStateChange, sendFileToWatch, sendUserInfoToWatch, type WatchState } from "watch-connectivity";
import { library } from "./seams/library";
import { kv } from "./seams/kv";
import { allForWatch, blockedBy, describe, fileNameOf, resultFor, shouldRetry, type SyncOutcome, type SyncSummary } from "./watchSyncCore";

/** id → filename: persisted so a re-launch does not re-queue already-delivered files. */
const KEY_DELIVERED = "watch.delivered";
/** id → filename: removals queued in a previous cycle but not yet confirmed as actually
 *  enqueued (e.g. native session was deactivating); retried on the next cycle. */
const KEY_PENDING_REMOVALS = "watch.pendingRemovals";
/** Milliseconds-since-epoch timestamp of the last completed sync. */
const KEY_LAST_SYNCED = "watch.lastSynced";
/** Most recent failure description, cleared after a clean sync. */
const KEY_FAILURE_REASON = "watch.failureReason";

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

/** Recording IDs that failed in this process. Not retried on their own; force=true clears them. */
const failed = new Set<string>();

// In-flight guard: coalesces concurrent syncToWatch calls so each file is transferred at most once
// per sync cycle. Multiple entry points fire within the same event loop turn without this flag.
let _inFlight = false;
// A forced call that arrived while _inFlight was true; drained once the current attempt settles.
let _pendingForce = false;
// A non-forced call (e.g. a watch-state completion) that arrived while _inFlight was true.
// Without this, the completion event is dropped and watch.delivered is never updated.
let _pendingNonForce = false;

/** One sync cycle. Syncs every recording with audio, sends removals, publishes summary. */
export async function syncToWatch(force = false): Promise<SyncOutcome> {
  if (_inFlight) {
    if (force) _pendingForce = true;
    else _pendingNonForce = true;
    return view.outcome ?? { kind: "nothing" };
  }
  _inFlight = true;
  view = { ...view, syncing: true };
  listeners.forEach((fn) => fn(view));
  try {
    const state = getWatchState();
    const blocked = blockedBy(state);
    if (blocked) return (publish(blocked, state), blocked);

    const lib = await library.load();
    const all = allForWatch(lib);
    const currentIds = new Set(all.map((m) => m.id));

    // Load persisted delivered map: recording id → file basename on the watch.
    // FIX(P1-1): loaded before the empty-library branch so deletions always send removals.
    const rawDelivered = await kv.get(KEY_DELIVERED);
    const deliveredMap: Record<string, string> = rawDelivered
      ? (JSON.parse(rawDelivered) as Record<string, string>)
      : {};

    // Load removals that were queued in a previous cycle but could not be confirmed as
    // actually enqueued (native guard fires when activationState != .activated). Retry them
    // now, then clear the record (the message is now in WCSession's persistent queue).
    const rawPending = await kv.get(KEY_PENDING_REMOVALS);
    const pendingRemovals: Record<string, string> = rawPending
      ? (JSON.parse(rawPending) as Record<string, string>)
      : {};
    for (const [id, file] of Object.entries(pendingRemovals)) {
      if (!currentIds.has(id)) sendUserInfoToWatch({ removeFile: file });
      delete pendingRemovals[id];
    }

    // Send removals for IDs that have left the library (runs even when library is empty).
    for (const id of Object.keys(deliveredMap)) {
      if (!currentIds.has(id)) {
        sendUserInfoToWatch({ removeFile: deliveredMap[id] });
        // Track in pendingRemovals so the removal is retried on the next cycle if the
        // native session was not activated when the message was first queued.
        pendingRemovals[id] = deliveredMap[id];
        delete deliveredMap[id];
      }
    }

    // FIX(P1-1): publish zero-of-zero summary and persist cleaned map before returning.
    if (all.length === 0) {
      await kv.set(KEY_DELIVERED, JSON.stringify(deliveredMap));
      await kv.set(KEY_PENDING_REMOVALS, JSON.stringify(pendingRemovals));
      const now = Date.now();
      await kv.set(KEY_LAST_SYNCED, String(now));
      await kv.remove(KEY_FAILURE_REASON);
      const summary: SyncSummary = { synced: 0, total: 0, lastSynced: now, failureReason: null };
      publish({ kind: "nothing" }, state, summary);
      return { kind: "nothing" };
    }

    let lastOutcome: SyncOutcome = { kind: "nothing" };
    let newFailureReason: string | null = null;

    for (const m of all) {
      const uri = await library.audioUri(m.id);
      if (!uri) continue;
      const file = fileNameOf(uri);

      if (force) failed.delete(m.id);

      // FIX(P1-2): re-record detection — same id, new filename → remove old file from watch.
      const prevFile = deliveredMap[m.id];
      if (prevFile !== undefined && prevFile !== file) {
        sendUserInfoToWatch({ removeFile: prevFile });
        delete deliveredMap[m.id];
      }

      const result = resultFor(state.finished, file);
      // FIX(P1-3): only confirm delivery from result.ok, never from a successful queue call.
      if (result?.ok) deliveredMap[m.id] = file;
      // Revoke if the watch couldn't keep the file
      if (result && !result.ok && deliveredMap[m.id] === file) delete deliveredMap[m.id];

      let outcome: SyncOutcome;
      if (state.pendingFiles.includes(file)) {
        outcome = { kind: "sending", title: m.title };
      } else if (!force && deliveredMap[m.id] === file) {
        outcome = { kind: "delivered", title: m.title };
      } else if (!force && (failed.has(m.id) || (result && !result.ok))) {
        outcome = { kind: "failed", title: m.title, error: result?.error };
        if (!newFailureReason) newFailureReason = `"${m.title}" failed${result?.error ? ` (${result.error})` : ""}`;
        failed.add(m.id);
      } else if (sendFileToWatch(uri, { id: m.id, title: m.title })) {
        // Queued successfully — NOT added to deliveredMap until result.ok arrives.
        outcome = { kind: "sending", title: m.title };
      } else {
        outcome = { kind: "failed", title: m.title };
        if (!newFailureReason) newFailureReason = `"${m.title}" could not be queued`;
        failed.add(m.id);
      }
      lastOutcome = outcome;
    }

    await kv.set(KEY_DELIVERED, JSON.stringify(deliveredMap));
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
      _pendingNonForce = false; // force subsumes non-force
      void syncToWatch(true).catch(() => {});
    } else if (_pendingNonForce) {
      _pendingNonForce = false;
      void syncToWatch(false).catch(() => {});
    }
  }
}

/** Resets the in-flight guard and all per-process state. Call in test `beforeEach` only. */
export function _resetInflight(): void {
  _inFlight = false;
  _pendingForce = false;
  _pendingNonForce = false;
  failed.clear();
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
  onWatchStateChange(run);
  AppState.addEventListener("change", (s) => {
    if (s === "active") run();
  });
  library.subscribe(run);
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
