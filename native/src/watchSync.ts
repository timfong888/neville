// Sends the newest recording to the paired Apple Watch without a tap (#664 spike).
// Runs at launch, when the watch's state changes (paired, installed), when a transfer finishes,
// when the app returns to the foreground, whenever the library changes, and on "Sync now" in Settings.
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { getWatchState, onWatchStateChange, sendFileToWatch, type WatchState } from "watch-connectivity";
import { library } from "./seams/library";
import { kv } from "./seams/kv";
import { blockedBy, describe, fileNameOf, pickForWatch, resultFor, shouldRetry, syncKey, type SyncOutcome } from "./watchSyncCore";

/** Set only when the system confirmed delivery (didFinish without error), never when a send was merely queued. */
const KEY = "watch.lastDelivered";
/** WCSession activation finishes well under a second; the later tries cover a watch that wakes up slowly. */
const RETRY_MS = [1000, 3000, 8000, 20000, 45000];

type View = { outcome: SyncOutcome | null; state: WatchState; text: string };
let view: View = { outcome: null, state: getWatchState(), text: describe(null, getWatchState()) };
const listeners = new Set<(v: View) => void>();
const publish = (outcome: SyncOutcome | null, state = getWatchState()) => {
  view = { outcome, state, text: describe(outcome, state) };
  listeners.forEach((fn) => fn(view));
};
/** Files that failed in this process. Not retried on their own, so a broken file cannot loop; "Sync now" clears it. */
const failed = new Set<string>();

// In-flight guard: coalesces concurrent syncToWatch calls so each file is
// transferred at most once per sync cycle.  Multiple entry points (launch,
// AppState foreground, library change, native connectivity state, Sync now)
// can fire within the same event loop turn; without this flag they would each
// read the same pending snapshot and queue duplicates.
let _inFlight = false;
// A forced call that arrived while _inFlight was true; drained once the
// current attempt settles so "Sync now" is never silently dropped.
let _pendingForce = false;

/** One attempt. `force` sends even when the record says this file was delivered or it failed earlier. */
export async function syncToWatch(force = false): Promise<SyncOutcome> {
  if (_inFlight) {
    if (force) _pendingForce = true;
    return view.outcome ?? { kind: "nothing" };
  }
  _inFlight = true;
  try {
    const state = getWatchState();
    const blocked = blockedBy(state);
    if (blocked) return (publish(blocked, state), blocked);
    const m = pickForWatch(await library.load());
    const uri = m ? await library.audioUri(m.id) : null;
    if (!m || !uri) return (publish({ kind: "nothing" }, state), { kind: "nothing" });
    const file = fileNameOf(uri);
    const key = syncKey(m, uri);
    if (force) failed.delete(file);
    let outcome: SyncOutcome;
    // A result the system reported since launch settles it before anything else is queued.
    const result = resultFor(state.finished, file);
    if (result?.ok && (await kv.get(KEY)) !== key) await kv.set(KEY, key);
    // The watch can report, after the system's successful didFinish, that it could not keep the file.
    if (result && !result.ok && (await kv.get(KEY)) === key) await kv.remove(KEY);
    if (state.pendingFiles.includes(file)) outcome = { kind: "sending", title: m.title };
    else if (!force && (await kv.get(KEY)) === key) outcome = { kind: "delivered", title: m.title };
    else if (!force && (failed.has(file) || (result && !result.ok))) outcome = { kind: "failed", title: m.title, error: result?.error };
    else if (sendFileToWatch(uri, { id: m.id, title: m.title })) outcome = { kind: "sending", title: m.title };
    else outcome = { kind: "failed", title: m.title };
    if (outcome.kind === "failed") failed.add(file);
    publish(outcome, state);
    return outcome;
  } finally {
    _inFlight = false;
    if (_pendingForce) {
      _pendingForce = false;
      void syncToWatch(true).catch(() => {});
    }
  }
}

/** Resets the in-flight guard. Call in test `beforeEach` only. */
export function _resetInflight(): void {
  _inFlight = false;
  _pendingForce = false;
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
  // The watch app finished installing, the watch was paired, or a queued transfer finished.
  onWatchStateChange(run);
  // Back from the Watch app on the iPhone, where the install happens.
  AppState.addEventListener("change", (s) => {
    if (s === "active") run();
  });
  library.subscribe(run);
}

/** The Settings row: what the sync last found, and a way to run it again. */
export function useWatchSync(): View & { syncNow: () => void } {
  const [v, setV] = useState(view);
  useEffect(() => {
    listeners.add(setV);
    setV(view);
    return () => void listeners.delete(setV);
  }, []);
  return { ...v, syncNow: () => void syncToWatch(true).catch(() => {}) };
}
