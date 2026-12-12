// Sinatra P1 (issue 596): Create's stop must not silence music owned by the Player.
//
// Without the fix, `playFile.stop()` called `mc.stop()` unconditionally, so a stale Create
// cleanup — from component unmount or a voice-end — could silence the shared musicPlayer
// even when the Player had already taken ownership. Tim's report: "music stopped from Library
// after several minutes" is explained by this path.
//
// Two root scenarios, both tested here:
//   A. Create owned the session, voice ended, Player restarted music — Create's cleanup fires.
//   B. Player owned the session throughout; Create piggybacked and its voice-end stops it.
import { describe, expect, it, vi } from "vitest";
import type { MusicEngine, MusicHandle } from "@/native/src/player/musicPlayer";
import { makeMusicPlayer } from "@/native/src/player/musicPlayer";
import { play } from "@/native/src/create/playback";
import type { Made } from "@/lib/create";

// ── minimal engine helpers ───────────────────────────────────────────────────

function makeHandle(): MusicHandle {
  return { play: vi.fn(), pause: vi.fn(), setVolume: vi.fn(), remove: vi.fn() };
}

function makeEngine(): MusicEngine & { handles: MusicHandle[] } {
  const handles: MusicHandle[] = [];
  return {
    handles,
    async load(): Promise<MusicHandle> {
      const h = makeHandle();
      handles.push(h);
      return h;
    },
  };
}

const TRACK_A = { id: "rise" as const, src: 1, volume: 0.3 };

// ── audio mock for playback.ts ────────────────────────────────────────────────

type OnStateFn = (st: Partial<{ playing: boolean; ended: boolean; failed: boolean; progress: number; index: number }>) => void;

const h = vi.hoisted(() => ({ onState: null as OnStateFn | null }));

vi.mock("@/native/src/seams/audio", () => ({
  audio: {
    configure: vi.fn(async () => undefined),
    save: vi.fn(async (name: string) => `file:${name}`),
    open: vi.fn((_srcs: string[], opts: { onState: OnStateFn }) => {
      h.onState = opts.onState;
      return { play: vi.fn(), stop: vi.fn() };
    }),
  },
}));

const made: Made = {
  lines: ["I am at peace."],
  title: "My wish",
  note: "",
  recording: { audio: new ArrayBuffer(8), mime: "audio/mpeg", voiceId: "v", voiceName: "Voice", starts: [0] },
};
const events = () => ({ onLine: vi.fn(), onEnd: vi.fn(), onError: vi.fn(), onPlaying: vi.fn() });
const tick = () => new Promise((r) => setTimeout(r, 0));

// ── SCENARIO A: Create → stop → Player → stale Create cleanup ────────────────

describe("Sinatra P1 — scenario A: stale Create cleanup does not kill Player-owned music", () => {
  it("FAILS without fix: mc.stop with old Create token is a no-op after Player takes over", async () => {
    const engine = makeEngine();
    const mp = makeMusicPlayer(engine);
    mp.setTarget(TRACK_A);

    // Create starts music — it becomes the owner.
    const createToken = mp.start(2);
    expect(createToken).toBeGreaterThan(0);
    await Promise.resolve(); // flush load

    expect(mp.view().active).toBe(true);

    // Create's voice ends naturally: it stops music with its ownership token.
    mp.stop(5, createToken);
    expect(mp.view().active).toBe(false);

    // Player takes over the music (new session → new token).
    const playerToken = mp.start(2);
    expect(playerToken).toBeGreaterThan(0);
    expect(playerToken).not.toBe(createToken); // different session
    expect(mp.view().active).toBe(true);

    // Stale Create cleanup fires with the old token.
    mp.stop(1, createToken); // must be a no-op — FAILS without fix

    expect(mp.view().active).toBe(true); // FAILS without fix (was false before ownership check)
  });
});

// ── SCENARIO B: Player owns session; Create piggybacks; Create voice-end must not stop it ──

describe("Sinatra P1 — scenario B: Create piggybacking on Player's session must not stop music", () => {
  it("FAILS without fix: Create piggyback start() returns 0 and its stop is a no-op", async () => {
    const engine = makeEngine();
    const mp = makeMusicPlayer(engine);
    mp.setTarget(TRACK_A);

    // Player starts music first.
    const playerToken = mp.start(2);
    expect(playerToken).toBeGreaterThan(0);
    await Promise.resolve(); // flush load

    expect(mp.view().active).toBe(true);

    // Create piggybacks — hasSession already true → returns 0 (guest).
    const createToken = mp.start(2);
    expect(createToken).toBe(0); // FAILS without fix if start() doesn't return 0 for guests

    // Create's voice ends → tries to stop with token 0 → must be a no-op.
    mp.stop(5, createToken); // ownerToken=0 ≠ sessionId → no-op  — FAILS without fix

    expect(mp.view().active).toBe(true); // FAILS without fix
  });

  // Integration: use real play() to verify the full playback.ts path.
  it("FAILS without fix: play() as a guest leaves Player-owned music running when voice ends", async () => {
    const engine = makeEngine();
    const mp = makeMusicPlayer(engine);
    mp.setTarget(TRACK_A);

    // Player starts music.
    mp.start(2);
    await Promise.resolve();
    expect(mp.view().active).toBe(true);

    // Create plays a recording using the same musicPlayer as mc.
    // mp already has an active session → play() gets token 0 (guest).
    h.onState = null;
    play(made, events(), { mc: mp });
    await tick(); // flush the async IIFE in playFile

    // Voice ends naturally — playFile must NOT stop the Player-owned music.
    h.onState?.({ ended: true });

    expect(mp.view().active).toBe(true); // FAILS without fix
  });
});
