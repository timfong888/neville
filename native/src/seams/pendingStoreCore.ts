// The pending-save store over plain files, written against a tiny file interface so the repo's
// unit tests can run it. Framework-free. One recording is two files: <id>.audio holds the bytes,
// <id>.json the record. The record is written last, so a record on the device always names a
// whole recording; a recording without a record is a put that was cut short.
import { type Manifestation, isUuid } from "@/lib/library/model";
import type { PendingSave, PendingStore } from "./pendingStore.types";

/** What the store needs from the device: plain files in one folder. Any call may fail part-way. */
export type PendingFiles = {
  list(): Promise<string[]>;
  /** Null when the file is missing. */
  readText(name: string): Promise<string | null>;
  /** Null when the file is missing. */
  readBytes(name: string): Promise<Uint8Array | null>;
  /** Creates or replaces the file. Throws when the device is full. */
  write(name: string, data: string | Uint8Array): Promise<void>;
  /** Does nothing when the file is missing. */
  remove(name: string): Promise<void>;
};

const RECORD = (id: string) => `${id}.json`;
const AUDIO = (id: string) => `${id}.audio`;
const RECORD_NAME = /^([0-9a-f-]{36})\.json$/;
const AUDIO_NAME = /^([0-9a-f-]{36})\.audio$/;

type Record_ = { variation: Manifestation; mime: string; fallbackUsed?: boolean };

function parseRecord(raw: string | null, id: string): Record_ | null {
  if (raw === null) return null;
  try {
    const p = JSON.parse(raw) as { variation?: { id?: unknown }; mime?: unknown; fallbackUsed?: unknown } | null;
    if (!p || typeof p !== "object" || !p.variation || p.variation.id !== id || typeof p.mime !== "string") return null;
    return { ...p, fallbackUsed: p.fallbackUsed === true ? true : undefined } as Record_;
  } catch {
    return null;
  }
}

export function makeFilePendingStore(files: PendingFiles): PendingStore {
  // One call at a time. put() yields between its two writes, and list() removes a recording that
  // has no record, so a list() that ran during a put() would sweep the recording being put.
  let tail: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = tail.then(fn, fn);
    tail = run.catch(() => undefined);
    return run;
  };
  return {
    put: (item) => inTurn(async () => {
      const id = item.variation.id;
      // An id becomes part of a file name, so only the id format the app itself makes is accepted.
      if (!isUuid(id)) throw new Error("That item has an id this device cannot store.");
      await files.write(AUDIO(id), item.bytes);
      await files.write(RECORD(id), JSON.stringify({ variation: item.variation, mime: item.mime, fallbackUsed: item.fallbackUsed }));
    }),
    list: () => inTurn(async () => {
      const names = await files.list();
      const ids = new Set(names.map((n) => RECORD_NAME.exec(n)?.[1]).filter((id): id is string => id !== undefined));
      const out: PendingSave[] = [];
      for (const id of ids) {
        const rec = parseRecord(await files.readText(RECORD(id)), id);
        const bytes = await files.readBytes(AUDIO(id));
        if (!rec || !bytes) {
          // Not a saveable pair (a record with no recording, or one that is not JSON): it can
          // never reach the library, so it is not kept and not counted.
          await files.remove(RECORD(id)).catch(() => undefined);
          await files.remove(AUDIO(id)).catch(() => undefined);
          continue;
        }
        out.push({ variation: rec.variation, bytes, mime: rec.mime, fallbackUsed: rec.fallbackUsed });
      }
      // A recording without a record is a put that was cut short before the record was written.
      for (const n of names) {
        const id = AUDIO_NAME.exec(n)?.[1];
        if (id && !ids.has(id)) await files.remove(n).catch(() => undefined);
      }
      return out;
    }),
    remove: (id) => inTurn(async () => {
      if (!isUuid(id)) return;
      // Record first: without it the recording is an orphan that the next list() removes.
      await files.remove(RECORD(id));
      await files.remove(AUDIO(id));
    }),
  };
}
