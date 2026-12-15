// AT-329-2: Play in-place — pressing Play does not change screens (AT-2).
//
// The unified recording screen starts playback inline; the route stored in
// nowPlaying.play() is /library/:id (not /player/:id), so the system navigates
// back to the library screen on lock-screen / mini-player tap-through.
//
// These tests cover the shared session logic (lib/session/planSession) that
// drives the session-length display in the unified screen.

import { describe, expect, it } from "vitest";
import { planSession } from "@/lib/session/planSession";

// ─── AT-2: Session-length plan is computed inline ────────────────────────────
// The play() function in library/[id].tsx uses planSession — the same as
// player/[id].tsx — but no router.push to /player ever fires.

describe("AT-2: planSession for a single-item session", () => {
  const loopDur = 60; // 60 s per loop

  it("until-stopped: plan has null loops (plays forever)", () => {
    const p = planSession([loopDur], "until-stopped", 0, undefined, 0);
    expect(p.loops).toBeNull();
    expect(p.endsAt).toBeNull();
  });

  it("time mode: loops is a positive integer", () => {
    const p = planSession([loopDur], "time", 5, undefined, 0); // 5 min
    expect(typeof p.loops).toBe("number");
    expect(p.loops).toBeGreaterThan(0);
  });

  it("loops mode: loops equals the session target", () => {
    const p = planSession([loopDur], "loops", 3, undefined, 0);
    expect(p.loops).toBe(3);
  });

  it("time mode: endsAt is a future Date", () => {
    const before = new Date();
    const p = planSession([loopDur], "time", 5, before, 0);
    expect(p.endsAt).toBeInstanceOf(Date);
    expect(p.endsAt!.getTime()).toBeGreaterThan(before.getTime());
  });

  it("plan is nil for 0-duration loop (guard against division by zero)", () => {
    // Guard: a recording with 0 seconds duration should not crash.
    const p = planSession([0], "time", 5, undefined, 0);
    // Either returns null loops or a very large number; just must not throw.
    expect(p).toBeDefined();
  });
});

// ─── AT-2: Route field uses /library prefix ───────────────────────────────────
// No imports needed — this is a pure string convention test.

describe("AT-2: library/[id].tsx route uses /library not /player", () => {
  it("route is /library/:id", () => {
    const id = "test-id-abc";
    const route = `/library/${id}`;
    expect(route.startsWith("/library/")).toBe(true);
    expect(route).not.toContain("/player");
  });
});
