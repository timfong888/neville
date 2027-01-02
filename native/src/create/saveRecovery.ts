// Keeps a paid result (Create, Deepen, Re-Record) until it is in the library (issue #672, the Leave contract).
//
// The result is written to the device's pending store before the first save attempt, so a
// force-quit, a reload or a crash between arriving and saving cannot lose it. A save is tried
// a bounded number of times; what still fails waits in the store for the next launch
// (replayPendingSaves, called from the root layout) or for a tap on the Library banner
// (usePendingSaves + replayPendingSaves). Nothing here talks to the server.
import { useSyncExternalStore } from "react";
import { type Manifestation, sameLines } from "@/lib/library/model";
import { library } from "../seams/library";
import { pendingStore } from "../seams/pendingStore";
import type { PendingSave } from "../seams/pendingStore.types";
import { type RerecordRequest, forgetAttempts, recordedAt } from "../unfinishedRerecord";

/** A re-record also carries the request it was made from, inside `variation`, which both stores write whole. */
type Kept = PendingSave & { variation: { rerecord?: RerecordRequest } };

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
const unstored = new Map<string, Kept>();
/** Ids whose save is running now, so a replay does not save them a second time. */
const saving = new Set<string>();

/** Waits before each save attempt: at once, then after one and two seconds. */
export const SAVE_DELAYS_MS = [0, 1_000, 2_000];
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export type SaveOutcome = { ok: true } | { ok: false; reason: string };

let rerecordSaved: (m: Manifestation) => void = () => undefined;
/** Calls `fn` when a re-record reaches the library, also from a replay. */
export const onRerecordSaved = (fn: typeof rerecordSaved): void => void (rerecordSaved = fn);

/**
 * What to write for a kept item. A re-record changes only the recording of the item as it is now, so an edit or a
 * rename made meanwhile stays. Null when the recording it replaces is gone: deleted, or a newer one (or this one) is held.
 */
async function toSave({ variation: { rerecord, ...made } }: Kept): Promise<Manifestation | null> {
  if (!rerecord) return made;
  const held = await library.get(made.id);
  if (!held || recordedAt(held) !== rerecord.replaces) return null;
  const { voiceId, voiceName, hasAudio, speedStep, cadenceStep, tone, lineStarts, lineEnds } = made;
  return {
    ...held, voiceId, voiceName, hasAudio, speedStep, cadenceStep, tone, lineStarts, lineEnds, recordedAt: made.recordedAt,
    updatedAt: Math.max(held.updatedAt, made.updatedAt), hasUnrecordedEdit: !sameLines(held.lines, rerecord.lines),
  };
}

/**
 * Saves with a bounded retry. Resolves to null only once the library confirms it holds the
 * recording, else the last error. On the web the library keeps the script and resolves when the
 * recording itself cannot be stored (no IndexedDB, or no room for a second copy); a script alone
 * is not delivery of a paid recording, so that counts as a failure and the kept copy stays.
 */
async function trySave(item: Kept): Promise<Error | null> {
  let last: Error | null = null;
  for (const wait of SAVE_DELAYS_MS) {
    if (wait) await sleep(wait);
    try {
      const next = await toSave(item);
      if (!next) return null;
      await library.save(next, { bytes: item.bytes, mime: item.mime });
      const stored = await library.get(next.id);
      if (!stored?.hasAudio) throw new Error("The recording could not be stored on this device.");
      if (item.variation.rerecord) {
        await forgetAttempts(next.id, next.recordedAt);
        rerecordSaved(next);
      }
      return null;
    } catch (e) {
      last = e instanceof Error ? e : new Error("Could not save the recording.");
    }
  }
  return last;
}

async function allPending(): Promise<Kept[]> {
  const byId = new Map<string, Kept>();
  for (const it of await pendingStore.list().catch(() => [] as PendingSave[])) byId.set(it.variation.id, it);
  for (const [id, it] of unstored) byId.set(id, it); // newer than a stored copy under the same id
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
 * the library holds with its audio is never written again, except by a re-record (see `toSave`). When the library cannot be read,
 * nothing is written and the copy stays for a later attempt.
 */
async function saveOnce(item: Kept): Promise<SaveOutcome> {
  const id = item.variation.id;
  saving.add(id);
  try {
    let held: Manifestation | null;
    try {
      held = await library.get(id);
    } catch {
      return { ok: false, reason: "The library could not be read. Try again." };
    }
    if (item.variation.rerecord || !held?.hasAudio) {
      const err = await trySave(item);
      if (err) return { ok: false, reason: err.message };
    }
    await forget(id);
    return { ok: true };
  } finally {
    saving.delete(id);
  }
}

/**
 * Keeps a paid result on the device, then saves it to the library. Never throws: on failure the
 * result stays in the pending store (or in memory when the device refused it) and the Library
 * banner offers a retry.
 */
export async function keepAndSave(item: Kept): Promise<SaveOutcome> {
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
 * Before a new paid re-record: saves the copy kept under this id, if there is one, and gives it with the outcome.
 * `beforeSave` runs first. Rejects when the device cannot say whether it keeps a copy.
 */
export async function saveKept(id: string, beforeSave: (kept: Kept["variation"]) => Promise<unknown>): Promise<{ kept: Kept["variation"]; saved: SaveOutcome } | null> {
  await replaying; // it may be saving this copy, and would remove a newer one kept under the same id
  saving.add(id);
  let item: Kept | undefined;
  try {
    item = unstored.get(id) ?? (await pendingStore.list()).find((it) => it.variation.id === id);
    if (!item) return null;
    await beforeSave(item.variation);
    return { kept: item.variation, saved: await saveOnce(item) };
  } finally {
    saving.delete(id);
    if (item) await recount();
  }
}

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
      for (const { variation: { id } } of await allPending()) {
        // Read again: an earlier item can take seconds, and this one may be saved or replaced by now.
        const item = (await allPending()).find((it) => it.variation.id === id);
        if (!item || saving.has(id)) continue;
        if (!(await saveOnce(item)).ok) failed++;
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
