import { sendFileToWatch } from "watch-connectivity";

export interface WatchSyncRecord {
  /** Idempotent per-recording id — used by the caller to track what has been sent. */
  id: string;
  fileUri: string;
}

// In-flight guard: coalesces concurrent syncToWatch calls so each file is
// transferred at most once per sync cycle.  Multiple entry points (launch,
// AppState foreground, library change, native connectivity state, Sync now)
// can fire within the same event loop turn; without this flag they would each
// read the same pending snapshot and queue duplicates.
let _inFlight = false;

/**
 * Transfers every pending recording to the watch.
 *
 * Concurrent callers are coalesced: the first call runs; any additional calls
 * that arrive while it is in progress return immediately without re-queueing.
 * The caller is responsible for re-triggering after the first run completes
 * if new files arrived in the meantime.
 *
 * @param getPending - Returns the recordings that still need to be transferred.
 *   Phase 2 will wire this to the real recording library + lastSent tracking.
 */
export async function syncToWatch(
  getPending: () => Promise<WatchSyncRecord[]>
): Promise<void> {
  if (_inFlight) return;
  _inFlight = true;
  try {
    const records = await getPending();
    for (const r of records) {
      sendFileToWatch(r.fileUri);
    }
  } finally {
    _inFlight = false;
  }
}

/** Resets the in-flight guard.  Call in test `beforeEach` only. */
export function _resetInflight(): void {
  _inFlight = false;
}
