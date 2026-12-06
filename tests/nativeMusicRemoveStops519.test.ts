// Regression for #519 (and why #184 and #434 kept coming back on a phone).
//
// Tim, 2026-12-05, build 194: "Click off on background music doesn't stop in Neville.
// Clicking to a different type of music doesn't stop the prior version."
//
// Cause, read in expo-audio 58 (ios/AudioModule.swift, Function("remove")): on iOS `remove()`
// only drops the player from the registry. It does not pause. The sound carries on until the
// JS object is garbage collected. Earlier tests modelled a removed player as silent, so they
// passed while the phone kept playing.
//
// This player model is truthful: only `pause()` stops the sound. Every test fails without the
// pause-before-remove in native/src/seams/music.native.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Bed = { src: unknown; loop: boolean; volume: number; duration: number; currentTime: number; sounding: boolean; removed: boolean; play(): void; pause(): void; remove(): void; seekTo(t: number): Promise<void> };
const h = vi.hoisted(() => ({ beds: [] as Bed[], duration: 60 }));
vi.mock("expo-audio", () => ({
  setAudioModeAsync: vi.fn(async () => undefined),
  createAudioPlayer: (src: unknown) => {
    const bed: Bed = {
      src, loop: false, volume: 1, duration: h.duration, currentTime: 0, sounding: false, removed: false,
      play() { this.sounding = true; },
      async seekTo(t: number) { this.currentTime = t; },
      pause() { this.sounding = false; },
      // iOS: leaves the registry, keeps playing.
      remove() { this.removed = true; },
    };
    h.beds.push(bed);
    return bed;
  },
}));
import { musicPlayer } from "@/native/src/seams/music.native";

const track = (id: "night-tide" | "morning-light" | "rise") => ({ id, src: `${id}.mp3`, volume: 0.3 });
const sounding = () => h.beds.filter((b) => b.sounding);
const flush = async () => { await vi.advanceTimersByTimeAsync(0); };

describe("#519: a music player that is let go is silent at once", () => {
  let f: ReturnType<typeof musicPlayer.attach>;
  beforeEach(async () => {
    vi.useFakeTimers();
    h.beds.length = 0;
    h.duration = 60;
    musicPlayer.setTarget(track("rise"));
    f = musicPlayer.attach();
    await flush();
    f.voice(true);
    expect(sounding().map((b) => b.src)).toEqual(["rise.mp3"]);
  });
  afterEach(() => {
    f.close();
    musicPlayer.setTarget(undefined);
    vi.useRealTimers();
  });

  it("Off stops the track at once", async () => {
    musicPlayer.setTarget(undefined);
    await flush();
    expect(sounding()).toEqual([]);
  });

  it("choosing another track stops the old one; only the new one sounds", async () => {
    musicPlayer.setTarget(track("night-tide"));
    await flush();
    expect(sounding().map((b) => b.src)).toEqual(["night-tide.mp3"]);
  });

  it("three quick changes leave exactly one track sounding", async () => {
    musicPlayer.setTarget(track("night-tide"));
    musicPlayer.setTarget(track("morning-light"));
    musicPlayer.setTarget(track("rise"));
    await flush();
    expect(sounding()).toHaveLength(1);
  });

  it("the session ending stops the track", async () => {
    f.close();
    await flush();
    expect(sounding()).toEqual([]);
  });

  it("Off in the middle of a loop crossfade stops both players", async () => {
    // Move into the last seconds of the track so the crossfade starts a second player.
    h.beds[0].currentTime = 57;
    await vi.advanceTimersByTimeAsync(600);
    expect(sounding()).toHaveLength(2);
    musicPlayer.setTarget(undefined);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sounding()).toEqual([]);
  });

  it("a fade-out at the natural end leaves nothing sounding after the fade", async () => {
    f.fade(5);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(sounding()).toEqual([]);
  });

  it("the old loop player is silent after a crossfade completes", async () => {
    h.beds[0].currentTime = 57;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sounding()).toHaveLength(1);
    expect(h.beds[0].sounding).toBe(false);
  });

  // PR 529 review (Sinatra P2): the loop scheduler stayed armed during a soft pause and could
  // start a second player, so music played while paused.
  it("a paused track never starts a loop crossfade", async () => {
    f.voice(false);
    h.beds[0].currentTime = 57; // inside the crossfade window while the pause fade runs
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.beds).toHaveLength(1);
    expect(sounding()).toEqual([]);
  });

  it("after a pause, resume plays one track and the loop crossfade works again", async () => {
    f.voice(false);
    await vi.advanceTimersByTimeAsync(5_000);
    f.voice(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sounding()).toHaveLength(1);
    h.beds[0].currentTime = 57;
    await vi.advanceTimersByTimeAsync(600);
    expect(sounding()).toHaveLength(2);
  });

  // PR 529 review (Codex P2): paused at the very end, the player has nothing left to play.
  it("resume after pausing at the end of the track rewinds, so it is not silent", async () => {
    f.voice(false);
    await vi.advanceTimersByTimeAsync(5_000);
    h.beds[0].currentTime = 60;
    f.voice(true);
    await vi.advanceTimersByTimeAsync(100);
    const live = sounding();
    expect(live).toHaveLength(1);
    expect(live[0].currentTime).toBe(0);
  });

  // PR 529 review (Sinatra P3): a fade-out late in a crossfade must keep the louder player.
  it("a fade-out late in a crossfade keeps the louder player, then ends silent", async () => {
    h.beds[0].currentTime = 57;
    await vi.advanceTimersByTimeAsync(3_000); // near the end of the 3 s crossfade
    expect(sounding()).toHaveLength(2);
    expect(h.beds[1].volume).toBeGreaterThan(h.beds[0].volume);
    f.fade(5);
    await flush();
    expect(sounding()).toEqual([h.beds[1]]);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(sounding()).toEqual([]);
  });
});
