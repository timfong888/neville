// Fake-clock test for the midnight-crossing streak bug (#740).
//
// The old subscriber in nowPlayingStore called recordListen only when status
// transitioned *into* playing. During Play All the status stays "playing" as
// tracks advance, so crossing midnight never credited the new day.
//
// wireStreakSub fixes this by tracking itemId changes: each new item fires
// recordListen(now). recordListen's own idempotency makes same-day advances
// no-ops; a post-midnight now is a different local day, so it increments the streak.
//
// Tests here are synchronous — jest.fn() is used for recordListen so there is
// nothing to flush. The streak day-accumulation logic is tested in streakStore.test.ts.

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

describe("wireStreakSub — midnight crossing in Play All", () => {
  it("credits both days when a session crosses midnight (the fix)", () => {
    // This test FAILS if wireStreakSub uses the old status-transition approach
    // (fires only when status changes to "playing") because Track B's itemId change
    // occurs while status stays "playing" — no transition, no call.
    // With the itemId-tracking fix, both track starts call recordListen.
    const recordListen = jest.fn().mockResolvedValue(undefined);
    const { subscribe, notify } = makeNotifier();

    let fakeNow = PRE_MIDNIGHT;
    let currentState = { status: "idle", itemId: "" };

    wireStreakSub({ subscribe, state: () => currentState, recordListen, now: () => fakeNow });

    // Track A starts playing at 23:59 (day 0)
    currentState = { status: "playing", itemId: "track-a" };
    notify();

    // Clock advances past midnight; Play All moves to Track B while still playing
    fakeNow = POST_MIDNIGHT;
    currentState = { status: "playing", itemId: "track-b" };
    notify();

    // recordListen must have been called with both timestamps.
    // POST_MIDNIGHT is a different local calendar day → streak increments to 2.
    expect(recordListen).toHaveBeenCalledTimes(2);
    expect(recordListen).toHaveBeenNthCalledWith(1, PRE_MIDNIGHT);
    expect(recordListen).toHaveBeenNthCalledWith(2, POST_MIDNIGHT);
  });

  it("fires recordListen once per unique new track advance (same-day idempotency is in streakStore)", () => {
    const recordListen = jest.fn().mockResolvedValue(undefined);
    const { subscribe, notify } = makeNotifier();
    let currentState = { status: "idle", itemId: "" };

    wireStreakSub({ subscribe, state: () => currentState, recordListen, now: () => D0 });

    for (const id of ["track-a", "track-b", "track-c"]) {
      currentState = { status: "playing", itemId: id };
      notify();
    }

    // wireStreakSub fires once per unique new item (3 items → 3 calls here).
    // streakStore.recordListen's idempotency collapses same-day calls to 1 streak day.
    expect(recordListen).toHaveBeenCalledTimes(3);
    expect(recordListen).toHaveBeenNthCalledWith(1, D0);
    expect(recordListen).toHaveBeenNthCalledWith(2, D0);
    expect(recordListen).toHaveBeenNthCalledWith(3, D0);
  });

  it("same track looping does not re-fire recordListen", () => {
    const recordListen = jest.fn().mockResolvedValue(undefined);
    const { subscribe, notify } = makeNotifier();
    let currentState = { status: "idle", itemId: "" };

    wireStreakSub({ subscribe, state: () => currentState, recordListen, now: () => D0 });

    // Same item fires many progress updates (looping "one" mode)
    currentState = { status: "playing", itemId: "track-a" };
    for (let i = 0; i < 5; i++) notify();

    expect(recordListen).toHaveBeenCalledTimes(1);
  });

  it("pause clears state so resume after midnight credits the new day", () => {
    const recordListen = jest.fn().mockResolvedValue(undefined);
    const { subscribe, notify } = makeNotifier();

    let fakeNow = PRE_MIDNIGHT;
    let currentState = { status: "idle", itemId: "" };

    wireStreakSub({ subscribe, state: () => currentState, recordListen, now: () => fakeNow });

    // Start playing at 23:59
    currentState = { status: "playing", itemId: "track-a" };
    notify();

    // Pause — clears lastItemId
    currentState = { status: "stopped-mid", itemId: "track-a" };
    notify();

    // Resume after midnight with the same track
    fakeNow = POST_MIDNIGHT;
    currentState = { status: "playing", itemId: "track-a" };
    notify();

    // Two calls: initial play (PRE_MIDNIGHT) and resume (POST_MIDNIGHT, new day)
    expect(recordListen).toHaveBeenCalledTimes(2);
    expect(recordListen).toHaveBeenNthCalledWith(1, PRE_MIDNIGHT);
    expect(recordListen).toHaveBeenNthCalledWith(2, POST_MIDNIGHT);
  });
});
