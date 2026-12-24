// Issue #803: playAll.jobStartingAt(itemId) starts the full playlist from a specific recording.
// (The Home loop text label this file also covered was removed by #828.)

import { describe, expect, it } from "vitest";
import { makePlayAll } from "@/native/src/player/playAll";

// ── Part 2: playAll.jobStartingAt ───────────────────────────────────────────

const items3 = [
  { id: "r1", src: "r1.wav", title: "R1" },
  { id: "r2", src: "r2.wav", title: "R2" },
  { id: "r3", src: "r3.wav", title: "R3" },
];

function makePA(items: typeof items3) {
  return makePlayAll({
    save: async (name) => `gap:${name}`,
    load: async () => items,
    bell: async () => false,
    duration: async () => 60,
    music: false,
  });
}

describe("#803 playAll.jobStartingAt starts the playlist from a specific recording", () => {
  it("starts at the named item, not the one after it", async () => {
    const pa = makePA(items3);
    const p = await pa.jobStartingAt("r2").prepare();
    expect(p).not.toBeNull();
    expect(p!.at(0).itemId).toBe("r2");
    expect(p!.at(0).total).toBe(3);
  });

  it("starts at the first item when id is the first in the list", async () => {
    const pa = makePA(items3);
    const p = await pa.jobStartingAt("r1").prepare();
    expect(p).not.toBeNull();
    expect(p!.at(0).itemId).toBe("r1");
  });

  it("falls back to the first item when id is not found", async () => {
    const pa = makePA(items3);
    const p = await pa.jobStartingAt("nonexistent").prepare();
    expect(p).not.toBeNull();
    expect(p!.at(0).itemId).toBe("r1");
  });

  it("sets loop: true so the playlist repeats", async () => {
    const pa = makePA(items3);
    const p = await pa.jobStartingAt("r2").prepare();
    expect(p!.loop).toBe(true);
  });

  it("evicts stale Home cache when a per-item build completes", async () => {
    const saves: string[] = [];
    const pa = makePlayAll({
      save: async (name) => { saves.push(name); return `blob:${name}`; },
      load: async () => items3,
      bell: async () => false,
      duration: async () => 60,
      music: false,
    });

    // Warm the Home cache.
    await pa.prepare();

    // Per-item build rewrites shared blobs; Home cache must be evicted.
    await pa.jobStartingAt("r2").prepare();

    // Re-preparing Home must trigger a fresh d.save (stale blob URLs must not be reused).
    saves.length = 0;
    await pa.prepare();
    expect(saves.length).toBeGreaterThan(0);
  });

  it("evicts per-item cache when Home rebuild completes", async () => {
    const saves: string[] = [];
    const pa = makePlayAll({
      save: async (name) => { saves.push(name); return `blob:${name}`; },
      load: async () => items3,
      bell: async () => false,
      duration: async () => 60,
      music: false,
    });

    // Warm the per-item cache.
    await pa.jobStartingAt("r2").prepare();

    // Home rebuild rewrites shared blobs; per-item cache must be evicted.
    await pa.prepare();

    // Re-preparing r2 must trigger a fresh d.save (stale blob URLs must not be reused).
    saves.length = 0;
    await pa.jobStartingAt("r2").prepare();
    expect(saves.length).toBeGreaterThan(0);
  });

  it("evicts stale per-item cache when a second recording is prepared", async () => {
    const saves: string[] = [];
    const pa = makePlayAll({
      save: async (name) => { saves.push(name); return `blob:${name}`; },
      load: async () => items3,
      bell: async () => false,
      duration: async () => 60,
      music: false,
    });

    // Prepare r2 — warms the cache for r2.
    await pa.jobStartingAt("r2").prepare();

    // Prepare r3 — buildFrom overwrites shared blob names; r2's cache must be evicted.
    await pa.jobStartingAt("r3").prepare();

    // Re-preparing r2 must trigger a fresh d.save (not reuse the now-stale entry).
    saves.length = 0;
    await pa.jobStartingAt("r2").prepare();
    expect(saves.length).toBeGreaterThan(0);
  });

  it("preserves an in-flight prepareFrom entry when a concurrent entry resolves first", async () => {
    const saves: string[] = [];
    let loadCount = 0;
    let resolveR2: ((items: typeof items3) => void) | null = null;
    const pa = makePlayAll({
      save: async (name) => { saves.push(name); return `blob:${name}`; },
      load: async () => {
        loadCount++;
        if (loadCount === 1) {
          // First call (r2) — block until released.
          return new Promise<typeof items3>((resolve) => { resolveR2 = resolve; });
        }
        return items3;
      },
      bell: async () => false,
      duration: async () => 60,
      music: false,
    });

    // Start r2 preparation (blocks on d.load).
    const r2Promise = pa.jobStartingAt("r2").prepare();

    // Start r3 preparation (d.load resolves immediately) and let it complete.
    await pa.jobStartingAt("r3").prepare();

    // r3 is done; r2 is still in-flight. The in-flight r2 entry must not have been evicted.
    // Release r2's d.load.
    resolveR2!(items3);
    const r2Result = await r2Promise;
    expect(r2Result).not.toBeNull();

    // r2 resolved and its cache entry is still in readyFrom (not evicted by r3).
    // Re-preparing r2 must use the cache — no new d.save calls.
    saves.length = 0;
    await pa.jobStartingAt("r2").prepare();
    expect(saves.length).toBe(0);
  });

  it("returns null when reset fires while d.load is in flight", async () => {
    let resolveLoad: ((items: typeof items3) => void) | null = null;
    const pa = makePlayAll({
      save: async (name) => `blob:${name}`,
      load: async () => new Promise<typeof items3>((resolve) => { resolveLoad = resolve; }),
      bell: async () => false,
      duration: async () => 60,
      music: false,
    });

    // Start prepare (blocks on d.load).
    const p = pa.jobStartingAt("r2").prepare();

    // Reset while d.load is in flight — simulates a library change mid-load.
    pa.reset();

    // Resolve d.load with valid items (mine !== gen after reset, so result must be null).
    resolveLoad!(items3);
    expect(await p).toBeNull();
  });

  it("prepare() fires subscribers after clearing the per-item cache", async () => {
    const pa = makePA(items3);

    // Warm the per-item cache for r2.
    await pa.jobStartingAt("r2").prepare();

    let notified = 0;
    pa.subscribe(() => { notified++; });

    // Home rebuild clears readyFrom and must notify subscribers so detail screens re-arm.
    await pa.prepare();

    expect(notified).toBeGreaterThan(0);
  });
});
