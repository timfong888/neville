// N445 browser saves use a per-occurrence event id, retained across retries.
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

describe("N445 AccountStore edit occurrences", () => {
  it("sends an occurrence id for the edited recording", async () => {
    const fetches: Array<[string, RequestInit | undefined]> = [];
    vi.stubGlobal("window", { dispatchEvent: vi.fn() });
    vi.stubGlobal("fetch", vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      fetches.push([url, init]);
      return Promise.resolve({ ok: true, json: () => Promise.resolve(String(url).endsWith("/edit") ? { editCount: 1 } : {}) });
    }));

    const store = new AccountStore();
    await store.updateManifestation(makeM(1), null);

    const [editUrl, editInit] = fetches.find(([u]) => u.endsWith("/edit")) ?? [];
    expect(editUrl).toBeDefined();
    const body = JSON.parse(editInit!.body as string);
    expect(body.editEventId).toMatch(new RegExp(`^edit:${ID}:`));
  });

  it("marks two same-count tab saves as new occurrences, so the server can reject the stale one", async () => {
    const fetches: Array<[string, RequestInit | undefined]> = [];
    vi.stubGlobal("window", { dispatchEvent: vi.fn() });
    vi.stubGlobal("fetch", vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      fetches.push([url, init]);
      return Promise.resolve({ ok: true, json: () => Promise.resolve(String(url).endsWith("/edit") ? { editCount: 3 } : {}) });
    }));

    await Promise.all([new AccountStore().updateManifestation(makeM(3), null), new AccountStore().updateManifestation(makeM(3), null)]);

    const ids = fetches.filter(([u]) => u.endsWith("/edit")).map(([, init]) => JSON.parse(init!.body as string).editEventId);
    expect(ids[0]).toBe(ids[1]);
    expect(fetches.filter(([u]) => u.endsWith("/edit")).every(([, init]) => JSON.parse(init!.body as string).retry === false)).toBe(true);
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

  it("N445-P2: accepts a lost response when reconciliation confirms the edit", async () => {
    vi.stubGlobal("window", { dispatchEvent: vi.fn() });
    let editPosts = 0;
    vi.stubGlobal("fetch", vi.fn().mockImplementation((url: string) => {
      if (String(url).endsWith("/edit")) {
        editPosts += 1;
        return editPosts === 1
          ? Promise.reject(new Error("response lost"))
          : Promise.resolve({ ok: true, json: () => Promise.resolve({ editCount: 1 }) });
      }
      if (String(url) === "/api/library") return Promise.resolve({ ok: true, json: () => Promise.resolve({ manifestations: [makeM(1)], playlists: [] }) });
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    }));

    await expect(new AccountStore().updateManifestation(makeM(1), null)).resolves.toBe(1);
    expect(editPosts).toBe(2);
  });
});
