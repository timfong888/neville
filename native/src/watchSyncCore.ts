// The rules of the watch spike, with no native imports so the unit tests run them:
// which recording goes to the watch, when a send is skipped, and what the Settings row says.
import type { Library, Manifestation } from "@/lib/library/model";
import type { WatchState } from "watch-connectivity";

/** What one sync attempt found. `title` is the recording the attempt was about. */
export type SyncOutcome =
  | { kind: "unsupported" }
  | { kind: "activating" }
  | { kind: "not-paired" }
  | { kind: "not-installed" }
  | { kind: "nothing" }
  | { kind: "already"; title: string }
  | { kind: "sent"; title: string }
  | { kind: "failed"; title: string };

/** The spike syncs one recording: the newest that has audio. */
export function pickForWatch(lib: Library): Manifestation | null {
  let best: Manifestation | null = null;
  for (const m of lib.manifestations) {
    if (!m.hasAudio) continue;
    if (!best || m.updatedAt > best.updatedAt) best = m;
  }
  return best;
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
 * The record of a send, kept on the phone so the same file is not queued again on every launch.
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

/** Retrying only helps while the session is still activating. */
export function shouldRetry(outcome: SyncOutcome): boolean {
  return outcome.kind === "activating";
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
    case "already":
      return state.pending > 0
        ? `“${outcome.title}” is on its way to your watch.`
        : `“${outcome.title}” is on your watch.`;
    case "sent":
      return `Sending “${outcome.title}” to your watch. Open Neville on the watch when it arrives.`;
    case "failed":
      return `“${outcome.title}” could not be queued. Try again with your watch nearby.`;
  }
}
