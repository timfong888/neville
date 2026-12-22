// Keeps a paid Deepen result until it is in the library (issue #672, the Leave contract).
//
// The result is written to the device's pending store before the first save attempt, so a
// force-quit, a reload or a crash between arriving and saving cannot lose it. A save is tried
// a bounded number of times; what still fails waits in the store for the next launch
// (replayPendingSaves, called from the root layout) or for a tap on the Library banner
// (usePendingSaves + replayPendingSaves). Nothing here talks to the server.
import { Alert } from "react-native";
import { useSyncExternalStore } from "react";
import type { Manifestation } from "@/lib/library/model";
import { library } from "../seams/library";
import { pendingStore } from "../seams/pendingStore";
import type { PendingSave } from "../seams/pendingStore.types";

export type PendingSavesState = {
  /** Paid recordings on this device that are not in the library and are not being saved right now. */
  failed: number;
  /** True while a replay is running. */
  busy: boolean;
};

let state: PendingSavesState = { failed: 0, busy: false };
const subs = new Set<() => void>();
const set = (p: Partial<PendingSavesState>): void => {
  state = { ...state, ...p };
  subs.forEach((f) => f());
};
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
const snapshot = () => state;
export const usePendingSaves = (): PendingSavesState => useSyncExternalStore(subscribe, snapshot, snapshot);

/** Items the device refused to store (full disk, blocked storage). Kept for this session only. */
const unstored = new Map<string, PendingSave>();
/** Ids whose save is running now, so a replay does not save them a second time. */
const saving = new Set<string>();

/** Waits before each save attempt: at once, then after one and two seconds. */
export const SAVE_DELAYS_MS = [0, 1_000, 2_000];
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export type SaveOutcome = { ok: true; fallbackUsed?: boolean } | { ok: false; reason: string };

/**
 * Saves with a bounded retry. Resolves to null only once the library confirms it holds the
 * recording, else the last error. On the web the library keeps the script and resolves when the
 * recording itself cannot be stored (no IndexedDB, or no room for a second copy); a script alone
 * is not delivery of a paid recording, so that counts as a failure and the kept copy stays.
 */
async function trySave(item: PendingSave): Promise<Error | null> {
  let last: Error | null = null;
  for (const wait of SAVE_DELAYS_MS) {
    if (wait) await sleep(wait);
    try {
      await library.save(item.variation, { bytes: item.bytes, mime: item.mime });
      const stored = await library.get(item.variation.id);
      if (!stored?.hasAudio) throw new Error("The recording could not be stored on this device.");
      return null;
    } catch (e) {
      last = e instanceof Error ? e : new Error("Could not save the recording.");
    }
  }
  return last;
}

async function allPending(): Promise<PendingSave[]> {
  const byId = new Map<string, PendingSave>();
  for (const it of await pendingStore.list().catch(() => [] as PendingSave[])) byId.set(it.variation.id, it);
  for (const [id, it] of unstored) if (!byId.has(id)) byId.set(id, it);
  return [...byId.values()];
}

async function forget(id: string): Promise<void> {
  unstored.delete(id);
  await pendingStore.remove(id).catch(() => undefined);
}

async function recount(): Promise<void> {
  const items = await allPending();
  set({ failed: items.filter((it) => !saving.has(it.variation.id)).length });
}

/**
 * Saves one kept result, or only removes the kept copy when the library already holds the
 * recording. The kept copy outlives a save whose cleanup failed, and the library item may have
 * been edited or re-recorded since; writing the copy over it again would undo that. So an item
 * the library holds with its audio is never written again. When the library cannot be read,
 * nothing is written and the copy stays for a later attempt.
 */
async function saveOnce(item: PendingSave): Promise<SaveOutcome> {
  const id = item.variation.id;
  saving.add(id);
  try {
    let held: Manifestation | null;
    try {
      held = await library.get(id);
    } catch {
      return { ok: false, reason: "The library could not be read. Try again." };
    }
    if (!held?.hasAudio) {
      const err = await trySave(item);
      if (err) return { ok: false, reason: err.message };
    }
    await forget(id);
    return { ok: true, fallbackUsed: item.fallbackUsed };
  } finally {
    saving.delete(id);
  }
}

/**
 * Keeps a paid result on the device, then saves it to the library. Never throws: on failure the
 * result stays in the pending store (or in memory when the device refused it) and the Library
 * banner offers a retry.
 */
export async function keepAndSave(item: PendingSave): Promise<SaveOutcome> {
  const id = item.variation.id;
  saving.add(id); // before the first await, so a replay that starts now leaves this item to us
  try {
    await pendingStore.put(item).catch(() => {
      unstored.set(id, item);
    });
    return await saveOnce(item);
  } finally {
    saving.delete(id);
    await recount();
  }
}

/**
 * Saves one pending result again, by id. When nothing is pending under that id, succeeds only if
 * the library confirms it holds the recording: a store that cannot be read is not a saved item.
 */
export async function retryPendingSave(id: string): Promise<SaveOutcome> {
  const item = (await allPending()).find((it) => it.variation.id === id);
  if (!item) {
    const stored = await library.get(id).catch(() => null);
    return stored?.hasAudio ? { ok: true } : { ok: false, reason: "The recording could not be found on this device. Try again." };
  }
  try {
    return await saveOnce(item);
  } finally {
    await recount();
  }
}

let replaying: Promise<number> | null = null;

/**
 * Saves every pending result that is not being saved already. Resolves to how many still failed.
 * Called once at launch and from the Library banner's "Tap to retry".
 */
export function replayPendingSaves(): Promise<number> {
  if (replaying) return replaying;
  replaying = (async () => {
    set({ busy: true });
    try {
      let failed = 0;
      let fallbackCount = 0;
      for (const item of await allPending()) {
        if (saving.has(item.variation.id)) continue;
        const result = await saveOnce(item);
        if (!result.ok) {
          failed++;
        } else if (result.fallbackUsed) {
          fallbackCount++;
        }
      }
      // Show at most one consolidated alert, deferred so the host view is mounted on cold launch.
      // 500 ms is enough for the root layout to attach on both iOS and Android.
      if (fallbackCount > 0) {
        setTimeout(() => {
          Alert.alert(
            "Script adjusted",
            fallbackCount === 1
              ? "We used your current script because the writer was unavailable."
              : `We used your current script for ${fallbackCount} recordings because the writer was unavailable.`,
          );
        }, 500);
      }
      await recount();
      return failed;
    } finally {
      replaying = null;
      set({ busy: false });
    }
  })();
  return replaying;
}

/** Exposed for tests. */
export const getPendingSavesState = (): PendingSavesState => state;
