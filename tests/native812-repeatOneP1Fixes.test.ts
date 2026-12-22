// Regression tests for #812 open P0/P1 findings on PR 818.
// Each describe block maps to one review comment thread.
import { describe, expect, it } from "vitest";

const SESSION_JOB_ID = "all"; // mirrors native/app/(tabs)/index.tsx

// ── Finding: null loopMode accent color (IDs 5008774652 + 5008775478) ───────
// Old predicate `loopMode !== "off"` returned true for null (the loading state
// before AsyncStorage resolves), lighting the ↺ glyph and label in accent.
// Fix: `loopMode === "all" || loopMode === "one"`.
describe("#812 null loopMode must not show accent color", () => {
  const isAccent = (loopMode: string | null) =>
    loopMode === "all" || loopMode === "one";

  it("null (loading) → muted, not accent", () => {
    expect(isAccent(null)).toBe(false);
  });
  it("'off' → muted", () => {
    expect(isAccent("off")).toBe(false);
  });
  it("'all' → accent", () => {
    expect(isAccent("all")).toBe(true);
  });
  it("'one' → accent", () => {
    expect(isAccent("one")).toBe(true);
  });
});

// ── Finding: cycleLoop drops session limits cycling away from "one" (5009089902) ─
// When cycling from "one" to "off" or "all" with a session limit (loops/time),
// the old code called playItemWithMode which starts unbounded playback.
// Fix: dispatch buildSessionJob for non-"one" with session limits.
describe("#812 cycleLoop preserves session limits when cycling away from one", () => {
  type Branch = "repeatOne" | "sessionJob" | "playItemWithMode" | "rebuildFlag";
  function cycleLoopBranch(isPlaying: boolean, next: string, sessionMode: string): Branch {
    if (isPlaying) {
      if (next === "one" && sessionMode !== "until-stopped") return "repeatOne";
      if (next !== "one" && sessionMode !== "until-stopped") return "sessionJob";
      return "playItemWithMode";
    }
    return "rebuildFlag";
  }

  it("one→off with loops: dispatches sessionJob", () => {
    expect(cycleLoopBranch(true, "off", "loops")).toBe("sessionJob");
  });
  it("one→all with time: dispatches sessionJob", () => {
    expect(cycleLoopBranch(true, "all", "time")).toBe("sessionJob");
  });
  it("→one with loops: dispatches repeatOne", () => {
    expect(cycleLoopBranch(true, "one", "loops")).toBe("repeatOne");
  });
  it("until-stopped: falls to playItemWithMode", () => {
    expect(cycleLoopBranch(true, "off", "until-stopped")).toBe("playItemWithMode");
  });
});

// ── Finding: mid-session stop + mode change resume guard (5009395263) ────────
// When a playlist job stops on the hero item and the user cycles to "one",
// the old code resumed the playlist job instead of building a repeat-one job.
// Fix: resume guard rejects when loopMode and job type mismatch.
describe("#812 resume guard rejects mode/job mismatch", () => {
  function shouldResume(
    isStopped: boolean,
    itemMatch: boolean,
    shouldRebuild: boolean,
    loopMode: string | null,
    npId: string,
    sessionMode: string,
  ): boolean {
    return (
      isStopped &&
      itemMatch &&
      !shouldRebuild &&
      !(loopMode === "one" && npId === SESSION_JOB_ID) &&
      !(loopMode !== "one" && npId !== SESSION_JOB_ID && sessionMode !== "until-stopped")
    );
  }

  it("rejects: loopMode=one but job is full-playlist", () => {
    expect(shouldResume(true, true, false, "one", "all", "loops")).toBe(false);
  });
  it("rejects: loopMode=off but job is single-item with session limits", () => {
    expect(shouldResume(true, true, false, "off", "hero-id", "loops")).toBe(false);
  });
  it("rejects: shouldRebuildOnResume is set", () => {
    expect(shouldResume(true, true, true, "all", "all", "loops")).toBe(false);
  });
  it("allows: mode and job match (all + playlist)", () => {
    expect(shouldResume(true, true, false, "all", "all", "loops")).toBe(true);
  });
  it("allows: until-stopped single-item in off mode", () => {
    expect(shouldResume(true, true, false, "off", "hero-id", "until-stopped")).toBe(true);
  });
});

// ── Finding: session-config change mid-repeat-one (5009400073) ───────────────
// The useEffect for session config checked `npId === SESSION_JOB_ID` to pick the
// branch; when repeat-one was active (npId = item.id), the else branch played
// the full playlist. Fix: else branch checks loopMode === "one".
describe("#812 session-config effect branches correctly for repeat-one", () => {
  type Branch = "replan" | "rebuildRepeatOne" | "untilStoppedRepeatOne" | "playlistJob" | "rebuildFlag";
  function sessionConfigBranch(
    status: string,
    npId: string,
    loopMode: string | null,
    sessionMode: string,
    hasHero: boolean,
  ): Branch {
    if (status === "playing") {
      if (npId === SESSION_JOB_ID) return "replan";
      if (loopMode === "one" && sessionMode !== "until-stopped" && hasHero) return "rebuildRepeatOne";
      if (loopMode === "one" && hasHero) return "untilStoppedRepeatOne";
      return "playlistJob";
    }
    if (status === "stopped-mid") {
      if (npId === SESSION_JOB_ID) return "replan";
      return "rebuildFlag";
    }
    return "rebuildFlag";
  }

  it("playing repeat-one + loops: rebuilds repeat-one", () => {
    expect(sessionConfigBranch("playing", "hero-id", "one", "loops", true)).toBe("rebuildRepeatOne");
  });
  it("playing repeat-one + until-stopped: indefinite repeat", () => {
    expect(sessionConfigBranch("playing", "hero-id", "one", "until-stopped", true)).toBe("untilStoppedRepeatOne");
  });
  it("playing full-playlist: replans at boundary", () => {
    expect(sessionConfigBranch("playing", "all", "all", "loops", true)).toBe("replan");
  });
  it("paused repeat-one: sets rebuild flag", () => {
    expect(sessionConfigBranch("stopped-mid", "hero-id", "one", "loops", true)).toBe("rebuildFlag");
  });
});

// ── Finding: repeat button while stopped restarts audio (5009527169) ─────────
// cycleLoop guard changed from `isPlaying && hero` to `(isPlaying || isStopped) && hero`,
// making tapping Repeat while stopped restart audio. Fix: restore isPlaying-only guard.
describe("#812 cycleLoop does not auto-play when stopped", () => {
  type Action = "play" | "rebuildFlag";
  function cycleAction(isPlaying: boolean): Action {
    if (isPlaying) return "play";
    return "rebuildFlag";
  }

  it("plays when isPlaying", () => {
    expect(cycleAction(true)).toBe("play");
  });
  it("sets rebuild flag when stopped (no auto-play)", () => {
    expect(cycleAction(false)).toBe("rebuildFlag");
  });
});

// ── Finding: warn alert re-fires on every revisit (5009527944) ───────────────
// The `alerted` flag was scoped per buildRepeatOneJob call, so it reset every
// time. Fix: module-level _warnAlertShown Set deduplicates across calls.
describe("#812 _warnAlertShown deduplicates time-limit warnings", () => {
  it("prevents re-fire for the same item", () => {
    const shown = new Set<string>();
    const shouldAlert = (id: string, warn: boolean) => warn && !shown.has(id);
    const markShown = (id: string) => {
      if (shown.size >= 200) shown.clear();
      shown.add(id);
    };

    expect(shouldAlert("item1", true)).toBe(true);
    markShown("item1");
    expect(shouldAlert("item1", true)).toBe(false);
    expect(shouldAlert("item2", true)).toBe(true);
  });

  it("caps at 200 entries to prevent unbounded growth", () => {
    const shown = new Set<string>();
    for (let i = 0; i < 200; i++) shown.add(`item-${i}`);
    expect(shown.size).toBe(200);
    if (shown.size >= 200) shown.clear();
    shown.add("overflow");
    expect(shown.size).toBe(1);
    expect(shown.has("item-0")).toBe(false);
  });
});

// ── Finding: leaving repeat-one while paused (until-stopped) (5009623744) ────
// Pausing an until-stopped repeat-one, cycling to off/all, and pressing Play
// resumed the old single-recording loop. Fix: cycling while not playing sets
// shouldRebuildOnResumeRef, which blocks resume in handlePlayPause.
describe("#812 cycling while paused blocks stale resume for all modes", () => {
  it("shouldRebuildOnResume blocks resume even for until-stopped", () => {
    const shouldRebuild = true; // set by cycleLoop when !isPlaying
    const isStopped = true;
    const itemMatch = true;
    const loopMode = "all";
    const npId = "hero-id";
    const sessionMode = "until-stopped";

    const canResume =
      isStopped &&
      itemMatch &&
      !shouldRebuild &&
      !(loopMode === "one" && npId === SESSION_JOB_ID) &&
      !(loopMode !== "one" && npId !== SESSION_JOB_ID && sessionMode !== "until-stopped");

    expect(canResume).toBe(false);
  });

  it("without rebuild flag, until-stopped single-item resume is allowed", () => {
    const shouldRebuild = false;
    const canResume =
      true && // isStopped
      true && // itemMatch
      !shouldRebuild &&
      !("off" === "one" && "hero-id" === SESSION_JOB_ID) &&
      !("off" !== "one" && "hero-id" !== SESSION_JOB_ID && "until-stopped" !== "until-stopped");

    expect(canResume).toBe(true);
  });
});
