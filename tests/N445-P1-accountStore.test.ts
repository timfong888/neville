// N445-P1-1 AccountStore sends the caller-provided editCount as the event-id target.
// The web page already increments editCount before calling updateManifestation;
// the store must NOT add another +1.
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountStore } from "@/lib/library/accountStore";
import type { Manifestation } from "@/lib/library/model";

const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function makeM(editCount: number): Manifestation {
  return {
    id: ID,
    title: "T",
    want: "w",
    firstName: "",
    lines: ["L"],
    voiceId: "v",
    voiceName: "V",
    hasAudio: false,
    createdAt: 0,
    updatedAt: 0,
    editCount,
  };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("N445-P1-1 AccountStore edit-event target count", () => {
  it("N445-P1-1: when editCount=1 is passed, the edit endpoint receives edit:{id}:1 not edit:{id}:2", async () => {
    const fetches: Array<[string, RequestInit | undefined]> = [];
    vi.stubGlobal("window", { dispatchEvent: vi.fn() });
    vi.stubGlobal("fetch", vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      fetches.push([url, init]);
      return Promise.resolve({ ok: true, json: () => Promise.resolve(String(url).endsWith("/edit") ? { editCount: 1 } : {}) });
    }));

    const store = new AccountStore();
    // Caller (web page) already incremented editCount from 0 → 1
    await store.updateManifestation(makeM(1), null);

    const [editUrl, editInit] = fetches.find(([u]) => u.endsWith("/edit")) ?? [];
    expect(editUrl).toBeDefined();
    const body = JSON.parse(editInit!.body as string);
    // Before fix: (1 ?? 0) + 1 = 2 → "edit:{id}:2"
    // After fix:  1 ?? 0 = 1     → "edit:{id}:1"
    expect(body.editEventId).toBe(`edit:${ID}:1`);
  });

  it("N445-P1-1: when editCount=3 is passed, the edit endpoint receives edit:{id}:3 not edit:{id}:4", async () => {
    const fetches: Array<[string, RequestInit | undefined]> = [];
    vi.stubGlobal("window", { dispatchEvent: vi.fn() });
    vi.stubGlobal("fetch", vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      fetches.push([url, init]);
      return Promise.resolve({ ok: true, json: () => Promise.resolve(String(url).endsWith("/edit") ? { editCount: 3 } : {}) });
    }));

    const store = new AccountStore();
    await store.updateManifestation(makeM(3), null);

    const [, editInit] = fetches.find(([u]) => u.endsWith("/edit")) ?? [];
    const body = JSON.parse(editInit!.body as string);
    expect(body.editEventId).toBe(`edit:${ID}:3`);
  });

  it("N445-P2: changed() fires after the edit POST, not between PUT and edit POST", async () => {
    // If changed() fires before the edit POST, a concurrent reload can read the old editCount
    // and the next edit reuses the already-applied event id — the increment is dropped.
    const sequence: string[] = [];
    vi.stubGlobal("window", {
      dispatchEvent: vi.fn(() => { sequence.push("changed"); }),
    });
    vi.stubGlobal("fetch", vi.fn().mockImplementation((url: string) => {
      sequence.push(String(url).endsWith("/edit") ? "editPost" : "put");
      return Promise.resolve({ ok: true, json: () => Promise.resolve(String(url).endsWith("/edit") ? { editCount: 1 } : {}) });
    }));

    const store = new AccountStore();
    await store.updateManifestation(makeM(1), null);

    const editIdx = sequence.indexOf("editPost");
    const changedIdx = sequence.indexOf("changed");
    expect(editIdx).toBeGreaterThanOrEqual(0);
    expect(changedIdx).toBeGreaterThan(editIdx);
  });

  it("N445-P1: reconciles and retries a failed edit POST instead of dropping the edit", async () => {
    vi.stubGlobal("window", { dispatchEvent: vi.fn() });
    let editPosts = 0;
    vi.stubGlobal("fetch", vi.fn().mockImplementation((url: string) => {
      if (String(url).endsWith("/edit")) {
        editPosts += 1;
        return Promise.resolve(editPosts === 1
          ? { ok: false, status: 500, json: () => Promise.resolve({ error: "Edit count unavailable." }) }
          : { ok: true, json: () => Promise.resolve({ editCount: 1 }) });
      }
      if (String(url) === "/api/library") return Promise.resolve({ ok: true, json: () => Promise.resolve({ manifestations: [makeM(0)], playlists: [] }) });
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    }));

    await expect(new AccountStore().updateManifestation(makeM(1), null)).resolves.toBe(1);
    expect(editPosts).toBe(2);
  });
});
