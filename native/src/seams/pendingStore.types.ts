import type { Manifestation } from "@/lib/library/model";

/** A paid recording that reached the device but is not in the library yet. */
export type PendingSave = { variation: Manifestation; bytes: Uint8Array; mime: string; fallbackUsed?: boolean };

/**
 * Where a paid result waits between arriving and being saved (issue #672). Phone: files in
 * the documents folder. Web: IndexedDB. Any call may fail; the caller keeps a copy in memory
 * for this session when it does.
 */
export interface PendingStore {
  /** Resolves only once the item is on the device, so a force-quit after it cannot lose the result. */
  put(item: PendingSave): Promise<void>;
  list(): Promise<PendingSave[]>;
  /** Does nothing when the item is not there. */
  remove(id: string): Promise<void>;
}
