import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeFileLibrary, type LibraryFiles } from "@/native/src/seams/libraryCore";
import type { DeviceLibrary } from "@/native/src/seams/library.types";

const mocks = vi.hoisted(() => ({ library: null as DeviceLibrary | null }));
vi.mock("@/native/src/accountStore", () => ({ currentView: () => ({ account: null, checked: true }) }));
vi.mock("@/native/src/config", () => ({ PAYWALL_ENABLED: true }));
vi.mock("@/native/src/api", () => ({ api: { manifest: async () => ({ audio: new ArrayBuffer(8), mime: "audio/mpeg", voiceId: "gemini-sulafat", lines: ["I am calm."], source: "personal", title: "I am calm" }) } }));
vi.mock("@/native/src/seams/kv", () => ({ kv: { get: async () => null, set: async () => true, remove: async () => {} } }));
vi.mock("@/native/src/seams/settings", () => ({ settings: { read: async () => ({ voiceId: "gemini-sulafat", pace: "slow", tone: "calm", speedStep: "default", cadenceStep: "natural" }), write: async () => true, subscribe: () => () => {} } }));
vi.mock("@/native/src/seams/library", () => ({ get library() { return mocks.library; } }));

function disk(): LibraryFiles {
  const files = new Map<string, string | Uint8Array>();
  return {
    list: async () => [...files.keys()],
    read: async (name) => (files.get(name) as string | undefined) ?? null,
    write: async (name, data) => { files.set(name, data); },
    move: async (from, to) => { files.set(to, files.get(from)!); files.delete(from); },
    remove: async (name) => { files.delete(name); },
    uri: async (name) => files.has(name) ? `file:///${name}` : null,
  };
}

beforeEach(() => vi.resetModules());

describe("native recording title persistence", () => {
  it("keeps a rename made during the first save and subsequent renames after reopening the library", async () => {
    const files = disk();
    const store = makeFileLibrary(files);
    const blocked = Promise.withResolvers<void>();
    const saving = Promise.withResolvers<void>();
    let first = true;
    mocks.library = { ...store, save: async (...args: Parameters<typeof store.save>) => {
      if (first) { first = false; saving.resolve(); await blocked.promise; }
      return store.save(...args);
    } };
    // Reload the stateful session after installing this test's device library.
    const session = await import("@/native/src/create/session");
    session.edit({ want: "I am calm" });
    expect(session.create()).toBe(true);
    await vi.waitFor(() => expect(session.getCreateState().made?.title).toBe("I am calm"));
    const save = session.save();
    await saving.promise;
    await session.renameRecording("Calm is mine");
    blocked.resolve();
    const id = await save;
    expect((await makeFileLibrary(files).get(id))?.title).toBe("Calm is mine");
    await Promise.all([session.renameRecording("I am at peace"), session.renameRecording("I sleep deeply")]);
    const reopened = makeFileLibrary(files);
    expect((await reopened.get(id))?.title).toBe("I sleep deeply");
    expect((await reopened.load()).manifestations.find((item) => item.id === id)?.title).toBe("I sleep deeply");
  });

  it("preserves a concurrent script edit when renaming a saved recording", async () => {
    const store = makeFileLibrary(disk());
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    mocks.library = { ...store, rename: async (id, title) => {
      entered.resolve();
      await resume.promise;
      await store.rename(id, title);
    } };
    // Reload the stateful session after installing this test's device library.
    const session = await import("@/native/src/create/session");
    session.edit({ want: "I am calm" });
    session.create();
    await vi.waitFor(() => expect(session.getCreateState().made).not.toBeNull());
    const id = await session.save();
    const rename = session.renameRecording("A new title");
    await entered.promise;
    const item = (await store.get(id))!;
    await store.save({ ...item, lines: ["A concurrent edit."] });
    resume.resolve();
    await rename;
    expect(await store.get(id)).toMatchObject({ title: "A new title", lines: ["A concurrent edit."] });
  });

  it("keeps the old title and reports a failed device write", async () => {
    const store = makeFileLibrary(disk());
    let fail = false;
    mocks.library = { ...store, rename: async (...args: Parameters<typeof store.rename>) => {
      if (fail) throw new Error("disk full");
      return store.rename(...args);
    } };
    // Reload the stateful session after installing this test's device library.
    const session = await import("@/native/src/create/session");
    session.edit({ want: "I am calm" });
    session.create();
    await vi.waitFor(() => expect(session.getCreateState().made).not.toBeNull());
    const id = await session.save();
    fail = true;
    await expect(session.renameRecording("I sleep deeply")).rejects.toThrow("disk full");
    expect(session.getCreateState().made?.title).toBe("I am calm");
    expect((await store.get(id))?.title).toBe("I am calm");
  });
});
