// Sends the newest recording to the paired Apple Watch without a tap (#664 spike).
// Runs once per launch, again whenever the library changes, and on "Sync now" in Settings.
import { useEffect, useState } from "react";
import { getWatchState, sendFileToWatch, type WatchState } from "watch-connectivity";
import { library } from "./seams/library";
import { kv } from "./seams/kv";
import { blockedBy, describe, pickForWatch, shouldRetry, syncKey, type SyncOutcome } from "./watchSyncCore";

const KEY = "watch.lastSent";
/** WCSession activation finishes well under a second; the later tries cover a watch that wakes up slowly. */
const RETRY_MS = [1000, 3000, 8000, 20000, 45000];

type View = { outcome: SyncOutcome | null; state: WatchState; text: string };
let view: View = { outcome: null, state: getWatchState(), text: describe(null, getWatchState()) };
const listeners = new Set<(v: View) => void>();
const publish = (outcome: SyncOutcome | null) => {
  const state = getWatchState();
  view = { outcome, state, text: describe(outcome, state) };
  listeners.forEach((fn) => fn(view));
};

/** One attempt. `force` sends even when the record says this file already went. */
export async function syncToWatch(force = false): Promise<SyncOutcome> {
  const blocked = blockedBy(getWatchState());
  if (blocked) return (publish(blocked), blocked);
  const m = pickForWatch(await library.load());
  const uri = m ? await library.audioUri(m.id) : null;
  if (!m || !uri) return (publish({ kind: "nothing" }), { kind: "nothing" });
  const key = syncKey(m, uri);
  if (!force && (await kv.get(KEY)) === key) return (publish({ kind: "already", title: m.title }), { kind: "already", title: m.title });
  const ok = sendFileToWatch(uri, { id: m.id, title: m.title });
  if (ok) await kv.set(KEY, key);
  const outcome: SyncOutcome = ok ? { kind: "sent", title: m.title } : { kind: "failed", title: m.title };
  publish(outcome);
  return outcome;
}

let started = false;
/** Call once at launch. Safe to call again; later calls do nothing. */
export function startWatchSync(): void {
  if (started) return;
  started = true;
  if (!getWatchState().supported) return publish({ kind: "unsupported" });
  const attempt = (i: number): void => {
    syncToWatch()
      .then((o) => {
        if (shouldRetry(o) && i < RETRY_MS.length) setTimeout(() => attempt(i + 1), RETRY_MS[i]);
      })
      .catch(() => {});
  };
  attempt(0);
  library.subscribe(() => void syncToWatch().catch(() => {}));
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
