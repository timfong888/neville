import { requireOptionalNativeModule, type EventSubscription } from "expo-modules-core";

/** One queued transfer that has finished. `ok` false means the watch never received the file. */
export type TransferResult = { file: string; ok: boolean; error?: string };

/** A snapshot of the phone's WCSession. All false (and `supported` false) where the module is absent: web, Android, tests. */
export type WatchState = {
  supported: boolean;
  /** WCSession activation is asynchronous; `paired` and `installed` read false until this is true. */
  activated: boolean;
  paired: boolean;
  installed: boolean;
  reachable: boolean;
  /** File transfers queued but not yet delivered. */
  pending: number;
  /** File names of those transfers, so the same file is not queued twice. */
  pendingFiles: string[];
  /** Transfers that finished while this process ran, oldest first. */
  finished: TransferResult[];
};

type Native = {
  addListener(event: "onWatchStateChange", listener: (state: WatchState) => void): EventSubscription;
  isAvailable(): boolean;
  state(): WatchState;
  takeMusicChoices(): string[];
  sendFile(fileUri: string, metadata: Record<string, string> | null): boolean;
  sendUserInfo(info: Record<string, string>): boolean;
};

const UNSUPPORTED: WatchState = { supported: false, activated: false, paired: false, installed: false, reachable: false, pending: 0, pendingFiles: [], finished: [] };

// Optional: the module exists only in the iOS build. Everywhere else the functions report "unsupported".
const native = requireOptionalNativeModule<Native>("WatchConnectivity");

/** True when the WCSession is active and the watch app is installed on the paired watch. */
export function isWatchAvailable(): boolean {
  return native?.isAvailable() ?? false;
}

/** The session's current state. Cheap; safe to poll. */
export function getWatchState(): WatchState {
  return native?.state() ?? UNSUPPORTED;
}

/** Drains selections received from the watch, including those received before JS subscribed. */
export function takeWatchMusicChoices(): string[] {
  return native?.takeMusicChoices() ?? [];
}

/**
 * Called when the session activates, the watch is paired/unpaired or the app is installed/removed on it,
 * and when a queued transfer finishes. Returns the unsubscribe; a no-op where the module is absent.
 */
export function onWatchStateChange(listener: (state: WatchState) => void): () => void {
  const sub: EventSubscription | undefined = native?.addListener("onWatchStateChange", listener);
  return () => sub?.remove();
}

/**
 * Queues a local audio file for transfer to the paired Apple Watch.
 * @param fileUri Local URI from expo-file-system (e.g. `file:///...`).
 * @param metadata Small string values delivered with the file (the watch shows `title`).
 * @returns `true` when the transfer was *queued*; delivery is reported later via `onWatchStateChange`
 *   (`finished`). `false` if the watch is unavailable or the file doesn't exist.
 */
export function sendFileToWatch(fileUri: string, metadata?: Record<string, string>): boolean {
  return native?.sendFile(fileUri, metadata ?? null) ?? false;
}

/**
 * Queues a dictionary for delivery to the watch app via `transferUserInfo`.
 * Use for control messages (e.g. `{ removeFile: "name.m4a" }`). Delivers even when the
 * watch is not reachable; a no-op where the module is absent.
 * @returns `true` when the message was successfully enqueued by WCSession; `false` when the
 *   session guard fired (not supported or not yet activated) and the call was silently dropped.
 */
export function sendUserInfoToWatch(info: Record<string, string>): boolean {
  return native?.sendUserInfo(info) ?? false;
}
