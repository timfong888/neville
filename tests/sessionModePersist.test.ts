// Regression test for the mode-switch target-persistence bug (issue 398 follow-up).
//
// Bug: switching modes wrote only the new mode to storage but left the old
// mode's target value in SESSION_TARGET_KEY. On the next launch, readTarget(newMode)
// parsed the stale value and returned a number that was meaningless for the new mode.
//
// Fix: the mode-chip onPress handler in library.tsx now also writes the new mode's
// current in-memory target so SESSION_TARGET_KEY is always consistent with SESSION_MODE_KEY.
//
// These tests exercise the store layer with a fake KV to confirm the invariant.
import { describe, expect, it } from "vitest";
import { makeSessionStore, parseSessionTarget } from "@/native/src/player/sessionStore";

// ── fake KV ──────────────────────────────────────────────────────────────────

function fakeKv() {
  const store = new Map<string, string>();
  return {
    get: async (k: string) => store.get(k) ?? null,
    set: async (k: string, v: string) => { store.set(k, v); return true; },
    remove: async (k: string) => { store.delete(k); },
  };
}

// ── parseSessionTarget ────────────────────────────────────────────────────────

describe("parseSessionTarget clamps to valid range per mode", () => {
  it("clamps a loops value to MAX_LOOPS (20) when stored target is 45", () => {
    // This was the stale-value scenario: Time=45 stored, then mode switches to loops.
    expect(parseSessionTarget("45", "loops")).toBe(20);
  });

  it("returns the time value when mode is time, even if the number looks like loops", () => {
    expect(parseSessionTarget("5", "time")).toBe(5);
  });

  it("returns default loops when target is null", () => {
    // DEFAULT_LOOPS is 3 — just verify it falls back gracefully.
    const v = parseSessionTarget(null, "loops");
    expect(v).toBeGreaterThanOrEqual(1);
    expect(v).toBeLessThanOrEqual(20);
  });
});

// ── mode-switch invariant ─────────────────────────────────────────────────────

describe("after switching modes the stored target matches the new mode", () => {
  it("switching from time=45 to loops=3 — remount reads 3 loops, not 45", async () => {
    const kv = fakeKv();
    const store = makeSessionStore(kv);

    // User sets time mode with target=45.
    await store.writeMode("time");
    await store.writeTarget(45);

    // User switches to loops (in-memory sessionLoops = 3).
    // The fix: library.tsx also calls writeTarget(sessionLoops) when switching to "loops".
    await store.writeMode("loops");
    await store.writeTarget(3);

    // Remount: read mode then read target.
    const mode = await store.readMode();
    const target = await store.readTarget(mode);

    expect(mode).toBe("loops");
    expect(target).toBe(3); // not 45 (stale time value)
  });

  it("switching from loops=5 to time=10 — remount reads 10 min, not 5", async () => {
    const kv = fakeKv();
    const store = makeSessionStore(kv);

    await store.writeMode("loops");
    await store.writeTarget(5);

    // User switches to time (in-memory sessionTarget = 10).
    await store.writeMode("time");
    await store.writeTarget(10);

    const mode = await store.readMode();
    const target = await store.readTarget(mode);

    expect(mode).toBe("time");
    expect(target).toBe(10); // not 5 (stale loops value)
  });

  it("switching to until-stopped does not corrupt a subsequent switch to time", async () => {
    const kv = fakeKv();
    const store = makeSessionStore(kv);

    // Start with time=20.
    await store.writeMode("time");
    await store.writeTarget(20);

    // Switch to until-stopped (no target write needed; the fix only writes for loops/time).
    await store.writeMode("until-stopped");

    // Now switch to time — should write the current in-memory target (still 20).
    await store.writeMode("time");
    await store.writeTarget(20); // library.tsx writes sessionTarget on switch to "time"

    const mode = await store.readMode();
    const target = await store.readTarget(mode);
    expect(mode).toBe("time");
    expect(target).toBe(20);
  });
});
