// Acceptance tests for the device-local daily listen streak (#729).
import { makeStreakStore } from "../player/streakStore";
import type { KV } from "../seams/kv.types";

function makeKv(): KV {
  const store: Record<string, string> = {};
  return {
    async get(key: string) { return store[key] ?? null; },
    async set(key: string, value: string) { store[key] = value; return true; },
    async remove(key: string) { delete store[key]; },
  };
}

const DAY = 86_400_000;

// UTC midnight in a UTC environment equals the local midnight, so local-day bucketing
// produces the same results as UTC-based bucketing here.
const D0 = Date.UTC(2026, 0, 1); // 2026-01-01T00:00:00Z
const D1 = D0 + DAY;             // 2026-01-02
const D3 = D0 + DAY * 3;         // 2026-01-04 (gap)

describe("streakStore", () => {
  it("first listen shows days=1 and todayDone=true", async () => {
    const s = makeStreakStore(makeKv());
    await s.recordListen(D0);
    const state = await s.read(D0);
    expect(state.days).toBe(1);
    expect(state.todayDone).toBe(true);
  });

  it("two listens on the same day count once (idempotent)", async () => {
    const s = makeStreakStore(makeKv());
    await s.recordListen(D0);
    await s.recordListen(D0 + 3600_000); // 1 h later, still day 0
    const state = await s.read(D0 + 3600_000);
    expect(state.days).toBe(1);
  });

  it("playing the same item twice records one play event", async () => {
    const s = makeStreakStore(makeKv());
    const now = D0 + 500;
    await s.recordListen(now);
    await s.recordListen(now); // exact same timestamp
    expect((await s.read(now)).days).toBe(1);
  });

  it("consecutive days increment the streak", async () => {
    const s = makeStreakStore(makeKv());
    await s.recordListen(D0);
    await s.recordListen(D1);
    expect((await s.read(D1)).days).toBe(2);
  });

  it("missed day resets streak to 1", async () => {
    const s = makeStreakStore(makeKv());
    await s.recordListen(D0);
    await s.recordListen(D1);
    await s.recordListen(D3); // skip D2
    expect((await s.read(D3)).days).toBe(1);
  });

  it("todayDone is false when last listen was yesterday", async () => {
    const s = makeStreakStore(makeKv());
    await s.recordListen(D0);
    const state = await s.read(D1);
    expect(state.todayDone).toBe(false);
    expect(state.days).toBe(1); // streak count still shows until today reads
  });

  it("empty store returns days=0 todayDone=false", async () => {
    const s = makeStreakStore(makeKv());
    const state = await s.read(D0);
    expect(state.days).toBe(0);
    expect(state.todayDone).toBe(false);
  });

  it("read returns days=0 when streak is broken (lastDay 2+ days old)", async () => {
    const s = makeStreakStore(makeKv());
    await s.recordListen(D0);
    await s.recordListen(D1);
    // D3 is two days after D1 — streak broke, badge must not show stale count
    const state = await s.read(D3);
    expect(state.days).toBe(0);
    expect(state.todayDone).toBe(false);
  });
});
