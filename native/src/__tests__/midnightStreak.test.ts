// Fake-clock test for the midnight-crossing streak bug (#740).
//
// The old subscriber in nowPlayingStore called recordListen only when status
// transitioned *into* playing. During Play All the status stays "playing" as
// tracks advance, so crossing midnight never credited the new day.
//
// wireStreakSub fixes this by tracking itemId changes AND local-day changes:
// each new item (or same item on a new day) fires recordListen(now).
// recordListen's own idempotency makes same-day advances no-ops; a
// post-midnight now is a different local day, so it increments the streak.
//
// Tests here use async+flush where the serialization queue is exercised, and
// stay synchronous for single-call cases. The streak day-accumulation logic is
// tested in streakStore.test.ts.

import { wireStreakSub } from "../player/midnightStreak";

const D0 = new Date(2026, 0, 1).getTime(); // 2026-01-01 00:00 local
const D1 = D0 + 86_400_000;               // 2026-01-02 00:00 local
const PRE_MIDNIGHT  = D1 - 60_000;         // 23:59:00 on day 0
const POST_MIDNIGHT = D1 + 60_000;         // 00:01:00 on day 1

function makeNotifier() {
  const fns = new Set<() => void>();
  return {
    subscribe: (fn: () => void) => { fns.add(fn); return () => { fns.delete(fn); }; },
    notify: () => fns.forEach((fn) => fn()),
  };
}

// Two microtask ticks are needed to drain one queued write:
// tick 1: resolved mock promise propagates through .catch()
// tick 2: .then(drainNext) fires, drainNext calls recordListen synchronously
async function flush() {
  await Promise.resolve();
  await Promise.resolve();
}

describe("wireStreakSub — midnight crossing in Play All", () => {
  it("credits both days when a session crosses midnight (the fix)", async () => {
    // This test FAILS if wireStreakSub uses the old status-transition approach
    // (fires only when status changes to "playing") because Track B's itemId change
    // occurs while status stays "playing" — no transition, no call.
    // With the itemId-tracking fix, both track starts call recordListen.
    const recordListen = jest.fn().mockResolvedValue(undefined);
    const { subscribe, notify } = makeNotifier();

    let fakeNow = PRE_MIDNIGHT;
    let currentState = { status: "idle", itemId: "" };

    wireStreakSub({ subscribe, state: () => currentState, recordListen, now: () => fakeNow });

    // Track A starts playing at 23:59 (day 0) — first call is synchronous
    currentState = { status: "playing", itemId: "track-a" };
    notify();
    expect(recordListen).toHaveBeenCalledTimes(1);
    expect(recordListen).toHaveBeenNthCalledWith(1, PRE_MIDNIGHT);

    // Clock advances past midnight; Play All moves to Track B while still playing.
    // Track B's call is queued behind Track A's in-flight write; flush to drain it.
    fakeNow = POST_MIDNIGHT;
    currentState = { status: "playing", itemId: "track-b" };
    notify();
    await flush();

    // Both timestamps must be recorded; POST_MIDNIGHT is a new local day → streak +1.
    expect(recordListen).toHaveBeenCalledTimes(2);
    expect(recordListen).toHaveBeenNthCalledWith(2, POST_MIDNIGHT);
  });

  it("fires recordListen once per unique new track advance (same-day idempotency is in streakStore)", async () => {
    const recordListen = jest.fn().mockResolvedValue(undefined);
    const { subscribe, notify } = makeNotifier();
    let currentState = { status: "idle", itemId: "" };

    wireStreakSub({ subscribe, state: () => currentState, recordListen, now: () => D0 });

    for (const id of ["track-a", "track-b", "track-c"]) {
      currentState = { status: "playing", itemId: id };
      notify();
      await flush();
    }

    // wireStreakSub fires once per unique new item (3 items → 3 calls here).
    // streakStore.recordListen's idempotency collapses same-day calls to 1 streak day.
    expect(recordListen).toHaveBeenCalledTimes(3);
    expect(recordListen).toHaveBeenNthCalledWith(1, D0);
    expect(recordListen).toHaveBeenNthCalledWith(2, D0);
    expect(recordListen).toHaveBeenNthCalledWith(3, D0);
  });

  it("same track looping does not re-fire recordListen on the same day", () => {
    const recordListen = jest.fn().mockResolvedValue(undefined);
    const { subscribe, notify } = makeNotifier();
    let currentState = { status: "idle", itemId: "" };

    wireStreakSub({ subscribe, state: () => currentState, recordListen, now: () => D0 });

    // Same item fires many progress updates (looping "one" mode, same day)
    currentState = { status: "playing", itemId: "track-a" };
    for (let i = 0; i < 5; i++) notify();

    expect(recordListen).toHaveBeenCalledTimes(1);
  });

  it("credits the new day when Play All loops the same recording across midnight", async () => {
    // Regression for the one-recording library case. makePlayAll returns the same
    // itemId every loop — lastItemId never changes — so an itemId-only check
    // would never call recordListen after midnight.
    const recordListen = jest.fn().mockResolvedValue(undefined);
    const { subscribe, notify } = makeNotifier();

    let fakeNow = PRE_MIDNIGHT;
    let currentState = { status: "idle", itemId: "" };

    wireStreakSub({ subscribe, state: () => currentState, recordListen, now: () => fakeNow });

    // Single-recording library plays "track-a" at 23:59
    currentState = { status: "playing", itemId: "track-a" };
    notify();
    expect(recordListen).toHaveBeenCalledTimes(1);

    // Clock crosses midnight; Play All loops the same "track-a" (same itemId, new day)
    fakeNow = POST_MIDNIGHT;
    notify();
    await flush();

    // Must fire twice: once for each calendar day, even though itemId is the same
    expect(recordListen).toHaveBeenCalledTimes(2);
    expect(recordListen).toHaveBeenNthCalledWith(1, PRE_MIDNIGHT);
    expect(recordListen).toHaveBeenNthCalledWith(2, POST_MIDNIGHT);
  });

  it("pause clears state so resume after midnight credits the new day", async () => {
    const recordListen = jest.fn().mockResolvedValue(undefined);
    const { subscribe, notify } = makeNotifier();

    let fakeNow = PRE_MIDNIGHT;
    let currentState = { status: "idle", itemId: "" };

    wireStreakSub({ subscribe, state: () => currentState, recordListen, now: () => fakeNow });

    // Start playing at 23:59
    currentState = { status: "playing", itemId: "track-a" };
    notify();
    expect(recordListen).toHaveBeenCalledTimes(1);

    // Pause — clears lastItemId
    currentState = { status: "stopped-mid", itemId: "track-a" };
    notify();

    // Resume after midnight with the same track
    fakeNow = POST_MIDNIGHT;
    currentState = { status: "playing", itemId: "track-a" };
    notify();
    await flush();

    // Two calls: initial play (PRE_MIDNIGHT) and resume (POST_MIDNIGHT, new day)
    expect(recordListen).toHaveBeenCalledTimes(2);
    expect(recordListen).toHaveBeenNthCalledWith(1, PRE_MIDNIGHT);
    expect(recordListen).toHaveBeenNthCalledWith(2, POST_MIDNIGHT);
  });

  it("serializes writes so a deferred pre-midnight call never overwrites the post-midnight increment", async () => {
    // Simulate the KV race: Track A's write is still in flight when Track B starts.
    // Without serialization both calls read the same old KV value and the
    // pre-midnight completion can overwrite the post-midnight increment.
    // With the queue fix, Track B's call is queued and executes only after Track A
    // resolves — no concurrent reads against the KV store.
    let resolveTrackA!: () => void;
    const trackASettled = new Promise<void>((res) => { resolveTrackA = res; });

    const callOrder: number[] = [];
    const recordListen = jest.fn().mockImplementation(async (now: number) => {
      callOrder.push(now);
      if (now === PRE_MIDNIGHT) await trackASettled;
    });

    const { subscribe, notify } = makeNotifier();
    let fakeNow = PRE_MIDNIGHT;
    let currentState = { status: "idle", itemId: "" };

    wireStreakSub({ subscribe, state: () => currentState, recordListen, now: () => fakeNow });

    // Track A starts at 23:59 — its recordListen will block until we release it
    currentState = { status: "playing", itemId: "track-a" };
    notify();

    // Track B fires after midnight while Track A is still in-flight
    fakeNow = POST_MIDNIGHT;
    currentState = { status: "playing", itemId: "track-b" };
    notify();

    // Track B's recordListen must not have started yet (serialized behind Track A)
    expect(recordListen).toHaveBeenCalledTimes(1);
    expect(callOrder).toEqual([PRE_MIDNIGHT]);

    // Unblock Track A — Track B should now run
    resolveTrackA();
    await flush();
    await flush(); // settle trackASettled + .catch + .then(drainNext) + drainNext call

    expect(recordListen).toHaveBeenCalledTimes(2);
    expect(callOrder).toEqual([PRE_MIDNIGHT, POST_MIDNIGHT]);
  });
});
