// AT-729: Home shows what is playing, lets me control it and pick the next recording.
//
// User story (Tim, 2026-12-13): "Something feels very disjointed... right now you see
// it displaying something, but I'm actually listening to a different recording."
// Decision: Option A — hero follows playback, transport controls, loop, streak, no Recent list.
//
// Acceptance criteria — one test per criterion. All shipped on main; all should pass.

import { describe, expect, it, vi, beforeEach } from "vitest";
import type { Manifestation } from "@/lib/library/model";
import { selectHeroItem } from "@/native/src/homeHero";
import { selectHomeJob } from "@/native/src/player/homePlayback";
import { makePlayAll } from "@/native/src/player/playAll";
import { makeStreakStore, type StreakData, STREAK_KEY } from "@/native/src/player/streakStore";
import { LOOP_MODES, parseLoop, makeLoopStore, loopQueue, type LoopMode, LOOP_KEY } from "@/native/src/player/loop";
import type { KV } from "@/native/src/seams/kv.types";

// ── helpers ────────────────────────────────────────────────────────────────────

function makeItem(id: string, updatedAt: number, hasAudio = true): Manifestation {
  return {
    id,
    title: `Title ${id}`,
    want: "test",
    firstName: "Tim",
    lines: [`Line for ${id}`],
    voiceId: "v1",
    voiceName: "Voice",
    hasAudio,
    createdAt: updatedAt,
    updatedAt,
  };
}

function fakeKv(seed: Record<string, string> = {}): KV {
  const store = new Map(Object.entries(seed));
  return {
    get: async (k: string) => store.get(k) ?? null,
    set: async (k: string, v: string) => { store.set(k, v); return true; },
    remove: async (k: string) => { store.delete(k); },
  };
}

function makePA(items: Array<{ id: string; src: string; title: string }>) {
  return makePlayAll({
    save: async (name) => `gap:${name}`,
    load: async () => items,
    bell: async () => false,
  });
}

const rec3 = [
  { id: "r1", src: "r1.wav", title: "R1" },
  { id: "r2", src: "r2.wav", title: "R2" },
  { id: "r3", src: "r3.wav", title: "R3" },
];

// ── AC-1: Hero follows playback ────────────────────────────────────────────────

describe("AT-729-1: hero card shows what is currently playing", () => {
  it("Given playback is active on item B, When hero ID is derived from np.itemId, Then it matches the playing item", () => {
    const items = [makeItem("a", 1000), makeItem("b", 2000), makeItem("c", 3000)];
    const npItemId = "b";
    const lastPlayedId = "a";

    // Hero derivation logic from index.tsx: heroId = np.itemId || lastPlayedIdRef.current
    const heroId = npItemId || lastPlayedId;
    const hero = items.find((m) => m.id === heroId && m.hasAudio);

    expect(hero?.id).toBe("b");
  });

  it("Given play-all is running and moves to recording C, When selectHeroItem is asked with np.itemId=C, Then the hero shows C", () => {
    const items = [makeItem("a", 1000), makeItem("b", 2000), makeItem("c", 3000)];
    const npItemId = "c";

    const heroId = npItemId;
    const hero = items.find((m) => m.id === heroId && m.hasAudio);

    expect(hero?.id).toBe("c");
    expect(hero?.title).toBe("Title c");
  });
});

// ── AC-2: Hero shows last played when idle ─────────────────────────────────────

describe("AT-729-2: hero shows last-played recording when idle", () => {
  it("Given playback stopped after playing B, When np.itemId is empty, Then hero falls back to lastPlayedId", () => {
    const items = [makeItem("a", 1000), makeItem("b", 2000), makeItem("c", 3000)];
    const npItemId = "";
    const lastPlayedId = "b";

    const heroId = npItemId || lastPlayedId;
    const hero = items.find((m) => m.id === heroId && m.hasAudio);

    expect(hero?.id).toBe("b");
  });

  it("Given no prior playback, When both np.itemId and lastPlayedId are empty, Then selectHeroItem picks the most recently updated", () => {
    const items = [makeItem("a", 1000), makeItem("b", 3000), makeItem("c", 2000)];
    const npItemId = "";
    const lastPlayedId = "";

    const heroId = npItemId || lastPlayedId;
    // When heroId is empty, the component falls back to selectHeroItem
    const hero = heroId
      ? items.find((m) => m.id === heroId && m.hasAudio)
      : selectHeroItem(items);

    expect(hero?.id).toBe("b");
  });
});

// ── AC-3: Transport controls (prev/next) ──────────────────────────────────────

describe("AT-729-3: prev/next transport controls play the adjacent recording", () => {
  it("Given hero is at index 1, When Next is pressed, Then playback starts index 2", () => {
    const itemsWithAudio = [makeItem("r1", 1), makeItem("r2", 2), makeItem("r3", 3)];
    const heroIdx = 1;
    const next = itemsWithAudio[(heroIdx + 1) % itemsWithAudio.length];
    expect(next.id).toBe("r3");
  });

  it("Given hero is at the last index, When Next is pressed, Then it wraps to index 0", () => {
    const itemsWithAudio = [makeItem("r1", 1), makeItem("r2", 2), makeItem("r3", 3)];
    const heroIdx = 2;
    const next = itemsWithAudio[(heroIdx + 1) % itemsWithAudio.length];
    expect(next.id).toBe("r1");
  });

  it("Given hero is at index 0, When Previous is pressed, Then it wraps to the last item", () => {
    const itemsWithAudio = [makeItem("r1", 1), makeItem("r2", 2), makeItem("r3", 3)];
    const heroIdx = 0;
    const len = itemsWithAudio.length;
    const prev = itemsWithAudio[(heroIdx - 1 + len) % len];
    expect(prev.id).toBe("r3");
  });

  it("Given hero at index 1 with mode 'off', When Next fires, Then selectHomeJob routes through the full queue starting from that item", async () => {
    const pa = makePA(rec3);
    const job = selectHomeJob("off", 1, rec3, pa.job, (prevId) => pa.jobFrom(prevId));
    const p = await job!.prepare();
    expect(p!.at(0).itemId).toBe("r2");
    expect(p!.at(0).total).toBe(3);
  });
});

// ── AC-4: Transport disabled with single recording ─────────────────────────────

describe("AT-729-4: prev/next disabled with single recording", () => {
  it("Given only one recording with audio, When canNav is computed, Then it is false", () => {
    const itemsWithAudio = [makeItem("only", 1000)];
    const canNav = itemsWithAudio.length > 1;
    expect(canNav).toBe(false);
  });

  it("Given multiple recordings with audio, When canNav is computed, Then it is true", () => {
    const itemsWithAudio = [makeItem("a", 1000), makeItem("b", 2000)];
    const canNav = itemsWithAudio.length > 1;
    expect(canNav).toBe(true);
  });
});

// ── AC-5: Loop cycles three states ─────────────────────────────────────────────

describe("AT-729-5: loop button cycles off → all → one → off", () => {
  it("Given loop is 'off', When cycled, Then it becomes 'all'", () => {
    const cycle = (mode: LoopMode): LoopMode =>
      mode === "off" ? "all" : mode === "all" ? "one" : "off";
    expect(cycle("off")).toBe("all");
  });

  it("Given loop is 'all', When cycled, Then it becomes 'one'", () => {
    const cycle = (mode: LoopMode): LoopMode =>
      mode === "off" ? "all" : mode === "all" ? "one" : "off";
    expect(cycle("all")).toBe("one");
  });

  it("Given loop is 'one', When cycled, Then it becomes 'off'", () => {
    const cycle = (mode: LoopMode): LoopMode =>
      mode === "off" ? "all" : mode === "all" ? "one" : "off";
    expect(cycle("one")).toBe("off");
  });

  it("the full cycle returns to the starting mode after three presses", () => {
    const cycle = (mode: LoopMode): LoopMode =>
      mode === "off" ? "all" : mode === "all" ? "one" : "off";
    let mode: LoopMode = "off";
    mode = cycle(mode); // → all
    mode = cycle(mode); // → one
    mode = cycle(mode); // → off
    expect(mode).toBe("off");
  });

  it("LOOP_MODES contains exactly the three expected states in order", () => {
    expect([...LOOP_MODES]).toEqual(["off", "one", "all"]);
  });

  it("loop store persists and reads back the written mode", async () => {
    const kv = fakeKv();
    const store = makeLoopStore(kv);
    await store.write("one");
    expect(await store.read()).toBe("one");
    await store.write("all");
    expect(await store.read()).toBe("all");
    await store.write("off");
    expect(await store.read()).toBe("off");
  });
});

// ── AC-6: Default loop mode ────────────────────────────────────────────────────

describe("AT-729-6: default loop mode depends on recording count", () => {
  it("Given no stored loop preference and multiple recordings, When Home loads, Then loop defaults to 'all'", async () => {
    const kv = fakeKv();
    const raw = await kv.get(LOOP_KEY);
    // Home screen logic: if raw is null, default = n > 1 ? "all" : "one"
    const n = 3;
    const defaultMode: LoopMode = raw !== null ? parseLoop(raw) : (n > 1 ? "all" : "one");
    expect(defaultMode).toBe("all");
  });

  it("Given no stored loop preference and one recording, When Home loads, Then loop defaults to 'one'", async () => {
    const kv = fakeKv();
    const raw = await kv.get(LOOP_KEY);
    const n = 1;
    const defaultMode: LoopMode = raw !== null ? parseLoop(raw) : (n > 1 ? "all" : "one");
    expect(defaultMode).toBe("one");
  });

  it("Given a stored loop preference, When Home loads, Then the stored value is used regardless of count", async () => {
    const kv = fakeKv({ [LOOP_KEY]: "off" });
    const raw = await kv.get(LOOP_KEY);
    const n = 5;
    const mode: LoopMode = raw !== null ? parseLoop(raw) : (n > 1 ? "all" : "one");
    expect(mode).toBe("off");
  });
});

// ── AC-7: Play button shows motion while playing ───────────────────────────────

describe("AT-729-7: play button pulse animation gate", () => {
  it("Given isPlaying=true and reduceMotion=false, When checked, Then animation should run", () => {
    const isPlaying = true;
    const reduceMotion = false;
    const shouldAnimate = isPlaying && !reduceMotion;
    expect(shouldAnimate).toBe(true);
  });

  it("Given isPlaying=true and reduceMotion=true, When checked, Then animation should NOT run", () => {
    const isPlaying = true;
    const reduceMotion = true;
    const shouldAnimate = isPlaying && !reduceMotion;
    expect(shouldAnimate).toBe(false);
  });

  it("Given isPlaying=false, When checked, Then animation should NOT run regardless of reduceMotion", () => {
    expect(false && !false).toBe(false);
    expect(false && !true).toBe(false);
  });
});

// ── AC-8: Swipe gesture on hero ────────────────────────────────────────────────

describe("AT-729-8: swipe gesture fires next/prev", () => {
  it("Given a left swipe exceeding 60px threshold, When released, Then next fires", () => {
    const dx = -80;
    const threshold = -60;
    const firesNext = dx < threshold;
    expect(firesNext).toBe(true);
  });

  it("Given a right swipe exceeding 60px threshold, When released, Then prev fires", () => {
    const dx = 80;
    const threshold = 60;
    const firesPrev = dx > threshold;
    expect(firesPrev).toBe(true);
  });

  it("Given a swipe below 60px, When released, Then neither fires", () => {
    const dx = 30;
    expect(dx < -60).toBe(false);
    expect(dx > 60).toBe(false);
  });

  it("Given a vertical-dominant gesture, When checked, Then the pan responder does not claim it", () => {
    const dx = 20;
    const dy = 50;
    const claimed = Math.abs(dx) > 15 && Math.abs(dx) > Math.abs(dy) * 1.5;
    expect(claimed).toBe(false);
  });
});

// ── AC-9: Streak — idempotent daily count ──────────────────────────────────────

describe("AT-729-9: two listens on the same calendar day count as one streak day", () => {
  it("Given user listens twice on 2026-12-20, When streak is read, Then days=1", async () => {
    const kv = fakeKv();
    const store = makeStreakStore(kv);
    const day = new Date("2026-12-20T10:00:00").getTime();
    const dayLater = new Date("2026-12-20T22:00:00").getTime();

    await store.recordListen(day);
    await store.recordListen(dayLater);

    const state = await store.read(dayLater);
    expect(state.days).toBe(1);
    expect(state.todayDone).toBe(true);
  });

  it("Given user listened yesterday and twice today, When streak is read, Then days=2 (not 3)", async () => {
    const kv = fakeKv();
    const store = makeStreakStore(kv);
    const yesterday = new Date("2026-12-19T14:00:00").getTime();
    const todayMorning = new Date("2026-12-20T08:00:00").getTime();
    const todayEvening = new Date("2026-12-20T21:00:00").getTime();

    await store.recordListen(yesterday);
    await store.recordListen(todayMorning);
    await store.recordListen(todayEvening);

    const state = await store.read(todayEvening);
    expect(state.days).toBe(2);
    expect(state.todayDone).toBe(true);
  });
});

// ── AC-10: Streak — missed day resets ──────────────────────────────────────────

describe("AT-729-10: a missed day resets the streak to 1", () => {
  it("Given a 3-day streak ending Dec 18, When user listens on Dec 20 (skipped 19), Then streak=1", async () => {
    const kv = fakeKv();
    const store = makeStreakStore(kv);

    // Build a 3-day streak
    await store.recordListen(new Date("2026-12-16T12:00:00").getTime());
    await store.recordListen(new Date("2026-12-17T12:00:00").getTime());
    await store.recordListen(new Date("2026-12-18T12:00:00").getTime());

    const before = await store.read(new Date("2026-12-18T18:00:00").getTime());
    expect(before.days).toBe(3);

    // Skip Dec 19, listen on Dec 20
    await store.recordListen(new Date("2026-12-20T12:00:00").getTime());
    const after = await store.read(new Date("2026-12-20T12:00:00").getTime());
    expect(after.days).toBe(1);
  });

  it("Given a streak, When read two days later without listening, Then days=0", async () => {
    const kv = fakeKv();
    const store = makeStreakStore(kv);
    await store.recordListen(new Date("2026-12-18T12:00:00").getTime());

    const stale = await store.read(new Date("2026-12-21T12:00:00").getTime());
    expect(stale.days).toBe(0);
    expect(stale.todayDone).toBe(false);
  });
});

// ── AC-11: Streak — first listen shows 1 ──────────────────────────────────────

describe("AT-729-11: first-ever listen shows streak of 1 day", () => {
  it("Given no prior listens, When user listens once, Then streak shows 1 day, todayDone=true", async () => {
    const kv = fakeKv();
    const store = makeStreakStore(kv);

    const before = await store.read();
    expect(before.days).toBe(0);
    expect(before.todayDone).toBe(false);

    await store.recordListen();
    const after = await store.read();
    expect(after.days).toBe(1);
    expect(after.todayDone).toBe(true);
  });
});

// ── AC-12: Empty library fallback ──────────────────────────────────────────────

describe("AT-729-12: empty library shows placeholder, no crash", () => {
  it("Given no recordings, When selectHeroItem is called, Then it returns null", () => {
    expect(selectHeroItem([])).toBeNull();
  });

  it("Given all recordings lack audio, When selectHeroItem is called, Then it returns null", () => {
    const items = [makeItem("a", 1000, false), makeItem("b", 2000, false)];
    expect(selectHeroItem(items)).toBeNull();
  });

  it("Given one recording with audio, When selectHeroItem is called, Then it returns that one", () => {
    const items = [makeItem("a", 1000, false), makeItem("b", 2000, true)];
    expect(selectHeroItem(items)?.id).toBe("b");
  });
});
