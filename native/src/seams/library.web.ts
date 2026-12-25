import { CHANGED, DeviceStore } from "@/lib/library/store";
import { makeUrlCache } from "./libraryCore";
import type { AudioBytes, DeviceLibrary, LibraryChange } from "./library.types";

export type { AudioBytes, DeviceLibrary, LibraryChange } from "./library.types";

// The website's own device store: records in localStorage, recordings in IndexedDB.
// Items saved on the website show up here, and the other way round.
const store = new DeviceStore();
const blob = (a: AudioBytes) => new Blob([a.bytes as BlobPart], { type: a.mime });
// One object URL per item. Another tab or the website can replace a recording, so every change clears them.
const urls = makeUrlCache((id) => store.getAudio(id));
if (typeof window !== "undefined") {
  window.addEventListener(CHANGED, urls.clear);
  window.addEventListener("storage", (e) => e.key?.startsWith("nv_library") && urls.clear());
}

// One change at a time, so the CHANGED event the store fires during a save is that save's own, and
// `pending` says what it changed (#728). Another tab's storage event carries no such detail.
let pending: LibraryChange | undefined;
let tail: Promise<unknown> = Promise.resolve();
const inTurn = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = tail.then(fn, fn);
  tail = run.catch(() => undefined);
  return run;
};

export const library: DeviceLibrary = {
  load: () => store.load(),
  async get(id) {
    return (await store.load()).manifestations.find((m) => m.id === id) ?? null;
  },
  save: (m, audio) => inTurn(async () => {
    if (audio !== undefined) urls.forget(m.id);
    const old = (await store.load()).manifestations.find((x) => x.id === m.id);
    pending = { id: m.id, title: m.title, sameAudio: audio === undefined };
    try {
      if (!old) await store.saveManifestation(m, audio ? blob(audio) : null);
      else await store.updateManifestation({ ...m, hasAudio: old.hasAudio }, audio ? blob(audio) : audio);
    } finally {
      pending = undefined;
    }
  }),
  rename: (id, title) => inTurn(async () => {
    pending = { id, title, sameAudio: true };
    try {
      await store.renameManifestation(id, title);
    } finally {
      pending = undefined;
    }
  }),
  remove: (id) => inTurn(async () => {
    urls.forget(id);
    await store.deleteManifestation(id);
  }),
  audioUri: (id) => urls.uri(id),
  subscribe(fn) {
    const onChanged = () => fn(pending);
    const onStorage = (e: StorageEvent) => e.key?.startsWith("nv_library") && fn();
    window.addEventListener(CHANGED, onChanged);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(CHANGED, onChanged);
      window.removeEventListener("storage", onStorage);
    };
  },
};
