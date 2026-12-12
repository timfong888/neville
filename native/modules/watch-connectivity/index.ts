import { requireNativeModule } from "expo-modules-core";

const module = requireNativeModule("WatchConnectivity");

/** True when the WCSession is active and the watch app is installed on the paired watch. */
export function isWatchAvailable(): boolean {
  return module.isAvailable();
}

/**
 * Queues a local audio file for transfer to the paired Apple Watch.
 * @param fileUri Local URI from expo-file-system (e.g. `file:///...`).
 * @returns `true` when the transfer was enqueued; `false` if the watch is unavailable or the file doesn't exist.
 */
export function sendFileToWatch(fileUri: string): boolean {
  return module.sendFile(fileUri);
}
