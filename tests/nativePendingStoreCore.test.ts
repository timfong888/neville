// The pending-save store over plain files (issue #672, PR #674): a paid Deepen result waits here
// between arriving on the device and being saved to the library, so a force-quit cannot lose it.
import { describe, expect, it } from "vitest";
import { type Manifestation, newId } from "@/lib/library/model";
import { type PendingFiles, makeFilePendingStore } from "@/native/src/seams/pendingStoreCore";

type Disk = PendingFiles & { files: Map<string, Uint8Array | string>; failWrite: (name: string) => boolean };
/** A folder in memory. `failWrite` makes one write throw, as a full disk or a killed app would. */
function disk(): Disk {
  const files = new Map<string, Uint8Array | string>();
  const d: Disk = {
    files,
    failWrite: () => false,
    list: async () => [...files.keys()],
    readText: async (name) => {
      const v = files.get(name);
      return typeof v === "string" ? v : null;
    },
    readBytes: async (name) => {
      const v = files.get(name);
      return v instanceof Uint8Array ? v : null;
    },
    write: async (name, data) => {
      if (d.failWrite(name)) throw new Error("disk full");
      files.set(name, data);
    },
    remove: async (name) => {
      files.delete(name);
    },
  };
  return d;
}

const item = (over: Partial<Manifestation> = {}): Manifestation => ({
  id: newId(), title: "A calm morning", want: "calm", firstName: "", lines: ["I am calm.", "I am here."],
  voiceId: "gemini-sulafat", voiceName: "Sulafat", hasAudio: true, createdAt: 1, updatedAt: 1, parentId: newId(), focus: "I am calm", durationMinutes: 5, ...over,
});
const mp3 = new Uint8Array([1, 2, 3]);

describe("pending-save store (files)", () => {
  it("keeps a result across a restart: a new store over the same files lists it, bytes intact", async () => {
    const d = disk();
    const m = item();
    await makeFilePendingStore(d).put({ variation: m, bytes: mp3, mime: "audio/mpeg" });
    const again = makeFilePendingStore(d); // a force-quit and reopen
    const listed = await again.list();
    expect(listed).toHaveLength(1);
    expect(listed[0].variation).toEqual(m);
    expect(listed[0].mime).toBe("audio/mpeg");
    expect(listed[0].bytes).toEqual(mp3);
  });

  it("writes the recording before the record, so a put cut short leaves nothing to list", async () => {
    const d = disk();
    const m = item();
    d.failWrite = (name) => name.endsWith(".json"); // the app dies between the two writes
    await expect(makeFilePendingStore(d).put({ variation: m, bytes: mp3, mime: "audio/mpeg" })).rejects.toThrow();
    expect(d.files.has(`${m.id}.audio`)).toBe(true);
    expect(await makeFilePendingStore(d).list()).toEqual([]);
    // The orphaned recording is tidied, so it does not sit on the device forever.
    expect(d.files.has(`${m.id}.audio`)).toBe(false);
  });

  it("remove forgets one result and leaves the others", async () => {
    const d = disk();
    const store = makeFilePendingStore(d);
    const a = item();
    const b = item();
    await store.put({ variation: a, bytes: mp3, mime: "audio/mpeg" });
    await store.put({ variation: b, bytes: mp3, mime: "audio/wav" });
    await store.remove(a.id);
    const listed = await store.list();
    expect(listed.map((x) => x.variation.id)).toEqual([b.id]);
    expect(d.files.size).toBe(2);
    await store.remove("not-an-id"); // never a file name
    expect(d.files.size).toBe(2);
  });

  it("refuses an id that is not a UUID, since the id becomes a file name", async () => {
    const store = makeFilePendingStore(disk());
    await expect(store.put({ variation: item({ id: "../etc" }), bytes: mp3, mime: "audio/mpeg" })).rejects.toThrow();
  });

  it("drops a record that is not JSON or names no recording, and keeps the rest", async () => {
    const d = disk();
    const good = item();
    const store = makeFilePendingStore(d);
    await store.put({ variation: good, bytes: mp3, mime: "audio/mpeg" });
    const broken = newId();
    d.files.set(`${broken}.json`, "{not json");
    d.files.set(`${broken}.audio`, mp3);
    const lonely = newId();
    d.files.set(`${lonely}.json`, JSON.stringify({ variation: item({ id: lonely }), mime: "audio/mpeg" }));
    const listed = await store.list();
    expect(listed.map((x) => x.variation.id)).toEqual([good.id]);
    expect([...d.files.keys()].sort()).toEqual([`${good.id}.audio`, `${good.id}.json`].sort());
  });

  it("a list() during a put() waits for it, so the sweep never removes the recording being put (P2)", async () => {
    const d = disk();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const write = d.write;
    // The record write stalls, as a slow disk would, with the recording already on the device.
    d.write = async (name, data) => {
      if (name.endsWith(".json")) await gate;
      await write(name, data);
    };
    const store = makeFilePendingStore(d);
    const m = item();
    const putting = store.put({ variation: m, bytes: mp3, mime: "audio/mpeg" });
    await new Promise((r) => setTimeout(r, 0)); // the recording is written; the record is waiting
    expect(d.files.has(`${m.id}.audio`)).toBe(true);

    const listing = store.list(); // a launch replay or a recount, at the worst moment
    release();
    await putting;
    const listed = await listing;

    expect(listed.map((x) => x.variation.id)).toEqual([m.id]);
    expect(listed[0].bytes).toEqual(mp3);
    expect(d.files.has(`${m.id}.audio`)).toBe(true);
    expect((await store.list()).map((x) => x.variation.id)).toEqual([m.id]);
  });
});
