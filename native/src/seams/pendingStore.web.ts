import type { PendingSave, PendingStore } from "./pendingStore.types";

export type { PendingSave, PendingStore } from "./pendingStore.types";

// The website's IndexedDB, in a database of its own so the library's store is untouched.
// A browser without IndexedDB (or one that blocks it) rejects every call; saveRecovery then
// keeps the result in memory for this session.
const DB = "neville-pending-saves";
const STORE = "saves";

type Row = { variation: PendingSave["variation"]; mime: string; bytes: Uint8Array };

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("no IndexedDB"));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// The transaction completes only once the write is durable, so put() resolves with the row on disk.
async function op<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = run(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export const pendingStore: PendingStore = {
  async put(item) {
    const row: Row = { variation: item.variation, mime: item.mime, bytes: item.bytes };
    await op("readwrite", (s) => s.put(row, item.variation.id));
  },
  async list() {
    const rows = await op<Row[]>("readonly", (s) => s.getAll());
    return rows
      .filter((r) => r && r.variation && r.bytes && typeof r.mime === "string")
      .map((r) => ({ variation: r.variation, mime: r.mime, bytes: r.bytes instanceof Uint8Array ? r.bytes : new Uint8Array(r.bytes as ArrayBufferLike) }));
  },
  async remove(id) {
    await op("readwrite", (s) => s.delete(id));
  },
};
