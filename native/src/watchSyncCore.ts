// The rules of the watch sync, with no native imports so the unit tests run them:
// which recordings go to the watch, when a send is skipped, and what the Settings row says.
import type { Library, Manifestation } from "@/lib/library/model";
import type { TransferResult, WatchState } from "watch-connectivity";

/** What one sync attempt found. `title` is the recording the attempt was about. */
export type SyncOutcome =
  | { kind: "unsupported" }
  | { kind: "activating" }
  | { kind: "not-paired" }
  | { kind: "not-installed" }
  | { kind: "nothing" }
  /** The record says this file reached the watch. */
  | { kind: "delivered"; title: string }
  /** Queued with the system; delivery is confirmed later. */
  | { kind: "sending"; title: string }
  | { kind: "failed"; title: string; error?: string };

/** All recordings with audio, sorted newest first (by updatedAt). */
export function allForWatch(lib: Library): Manifestation[] {
  return lib.manifestations.filter((m) => m.hasAudio).sort((a, b) => b.updatedAt - a.updatedAt);
}

/** The spike syncs one recording: the newest that has audio. @deprecated use allForWatch */
export function pickForWatch(lib: Library): Manifestation | null {
  return allForWatch(lib)[0] ?? null;
}

/** Aggregate state reported to Settings after each sync cycle. */
export type SyncSummary = {
  synced: number;
  total: number;
  lastSynced: number | null;
  failureReason: string | null;
};

function formatAge(ts: number): string {
  const diff = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins === 1) return "1 min ago";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs === 1) return "1 hr ago";
  if (hrs < 24) return `${hrs} hr ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

/** The count line shown in Settings: "N of M on watch · Last synced X · failure reason". */
export function describeSummary(s: SyncSummary): string {
  const count = `${s.synced} of ${s.total} on watch`;
  const time = s.lastSynced !== null ? ` · Last synced ${formatAge(s.lastSynced)}` : "";
  const reason = s.failureReason ? ` · ${s.failureReason}` : "";
  return `${count}${time}${reason}`;
}

/** The last path segment of a file URI, decoded, so `My%20Recording.m4a` reads `My Recording.m4a`. */
export function fileNameOf(uri: string): string {
  const tail = uri.split("?")[0].split("/").pop() ?? uri;
  try {
    return decodeURIComponent(tail);
  } catch {
    return tail;
  }
}

/**
 * The record of a delivery, kept on the phone so the same file is not queued again on every launch.
 * A re-recording gets a new file name, so it is a new key and is sent.
 */
export function syncKey(m: Manifestation, uri: string): string {
  return `${m.id}:${fileNameOf(uri)}`;
}

/** The state alone can rule a sync out before any file is read. Null means "go ahead". */
export function blockedBy(state: WatchState): SyncOutcome | null {
  if (!state.supported) return { kind: "unsupported" };
  if (!state.activated) return { kind: "activating" };
  if (!state.paired) return { kind: "not-paired" };
  if (!state.installed) return { kind: "not-installed" };
  return null;
}

/** Retrying on a timer only helps while the session is still activating; the other states change by events. */
export function shouldRetry(outcome: SyncOutcome): boolean {
  return outcome.kind === "activating";
}

/**
 * What the system reported for `file`, newest result wins. `transferFile` only queues; the result arrives
 * later, and only an `ok` result means the watch has the file. Null while nothing has finished.
 */
export function resultFor(finished: TransferResult[], file: string): TransferResult | null {
  for (let i = finished.length - 1; i >= 0; i--) if (finished[i].file === file) return finished[i];
  return null;
}

/** The sentence under "Apple Watch" in Settings. */
export function describe(outcome: SyncOutcome | null, state: WatchState): string {
  if (!outcome) return "Checking for a paired watch…";
  switch (outcome.kind) {
    case "unsupported":
      return "This device cannot talk to an Apple Watch.";
    case "activating":
      return "Connecting to your watch…";
    case "not-paired":
      return "No Apple Watch is paired with this iPhone.";
    case "not-installed":
      return "Neville is not installed on your watch yet. Install it from the Watch app on your iPhone.";
    case "nothing":
      return "No recording with audio to sync yet. Make one, and it syncs on its own.";
    case "delivered":
      return `“${outcome.title}” is on your watch.`;
    case "sending":
      return state.reachable
        ? `Sending “${outcome.title}” to your watch…`
        : `“${outcome.title}” is queued. It arrives when your watch is nearby.`;
    case "failed":
      return `“${outcome.title}” did not reach your watch${outcome.error ? ` (${outcome.error})` : ""}. Tap Sync now to try again.`;
  }
}
