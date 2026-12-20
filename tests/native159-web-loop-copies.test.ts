// #159: the web seam must free player-loop-* blob URLs after a Loop All session stops,
// never revoke a clip in use by an open session, and handle quick All→Off→All without
// leaving stale copies that break playback.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayState } from "@/native/src/seams/types";
import { makeNowPlaying, type PlayJob, type Prepared } from "@/native/src/player/nowPlaying";

// ── Fakes for the browser environment ──────────────────────────────────

class FakeAudio {
  static all: FakeAudio[] = [];
  src = "";
  currentTime = 0;
  duration = Number.NaN;
  ended = false;
  preload = "";
  onplay: (() => void) | null = null;
  onpause: (() => void) | null = null;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ontimeupdate: (() => void) | null = null;
  onloadeddata: (() => void) | null = null;
  oncanplay: (() => void) | null = null;
  onplaying: (() => void) | null = null;
  onloadedmetadata: (() => void) | null = null;
  play = vi.fn(async () => { this.onplay?.(); });
  pause = vi.fn();
  removeAttribute() {}
  constructor() { FakeAudio.all.push(this); }
}

let blobCounter = 0;
const created = new Set<string>();
const revoked = new Set<string>();

beforeEach(() => {
  FakeAudio.all.length = 0;
  blobCounter = 0;
  created.clear();
  revoked.clear();
  (globalThis as { Audio?: unknown }).Audio = FakeAudio;
  (globalThis as { fetch?: unknown }).fetch = vi.fn(async () => ({ blob: async () => new Blob(["x"]) }));
  (globalThis.URL as { createObjectURL?: unknown }).createObjectURL = vi.fn(() => {
    const url = `blob:test-${++blobCounter}`;
    created.add(url);
    return url;
  });
  (globalThis.URL as { revokeObjectURL?: unknown }).revokeObjectURL = vi.fn((url: string) => {
    revoked.add(url);
  });
  vi.resetModules();
});

async function loadSeam() {
  return (await import("@/native/src/seams/audio.web")).audio;
}

// ── AT-1: after Loop All stops, no player-loop-* clips remain ─────────

describe("#159 AT-1: release frees player-loop-* clips after stop", () => {
  it("revokes every player-loop-* blob URL on release", async () => {
    const audio = await loadSeam();
    const url0 = await audio.keep("player-loop-0-", "http://example.com/a.wav");
    const url1 = await audio.keep("player-loop-1-", "http://example.com/b.wav");
    const other = await audio.keep("gap-clip", "http://example.com/gap.wav");

    expect(revoked.has(url0)).toBe(false);
    expect(revoked.has(url1)).toBe(false);

    audio.release("player-loop-");

    expect(revoked.has(url0)).toBe(true);
    expect(revoked.has(url1)).toBe(true);
    expect(revoked.has(other)).toBe(false);
  });

  it("nowPlaying calls release when a Library loop ends", async () => {
    const released: string[] = [];
    const opens: Array<{ srcs: string[]; o: { onState(s: PlayState): void } }> = [];
    let count = 0;
    const fakeAudio = {
      configure: async () => {},
      opened: () => count,
      release(prefix: string) { released.push(prefix); },
      open(srcs: string[], o: { title: string; loop?: boolean; onState(s: PlayState): void }) {
        count++;
        const s = { srcs, o, play: vi.fn(), pause: vi.fn(), stop: vi.fn() };
        opens.push(s);
        return s;
      },
    };
    const np = makeNowPlaying(fakeAudio);
    const allJob: PlayJob = {
      id: "all", title: "Neville", route: "/library", empty: "",
      prepare: async (): Promise<Prepared> => ({
        clips: ["a.mp3", "gap.wav", "b.mp3", "gap.wav"], loop: true,
        at: (i) => ({ title: `T${i}`, position: i + 1, total: 2, itemId: `m${i}` }),
      }),
    };
    await np.play(allJob);
    expect(released).toEqual([]);

    np.stop();
    expect(released).toEqual(["player-loop-"]);
  });

  it("does not call release for a single-item job", async () => {
    const released: string[] = [];
    let count = 0;
    const fakeAudio = {
      configure: async () => {},
      opened: () => count,
      release(prefix: string) { released.push(prefix); },
      open(srcs: string[], o: { title: string; loop?: boolean; onState(s: PlayState): void }) {
        count++;
        return { play: vi.fn(), pause: vi.fn(), stop: vi.fn() };
      },
    };
    const np = makeNowPlaying(fakeAudio);
    const singleJob: PlayJob = {
      id: "m1", title: "Calm", route: "/player/m1", empty: "",
      prepare: async (): Promise<Prepared> => ({
        clips: ["a.mp3"], loop: false,
        at: () => ({ title: "Calm", position: 1, total: 1, itemId: "m1" }),
      }),
    };
    await np.play(singleJob);
    np.stop();
    expect(released).toEqual([]);
  });

  it("calls onLoopRelease callback when Library loop ends, not for single jobs", async () => {
    // P1 regression guard: nowPlaying must invoke opts.onLoopRelease so the caller can
    // reset any cache that holds references to the blob URLs released in the same end().
    const loopReleased: string[] = [];
    let count = 0;
    const fakeAudio = {
      configure: async () => {},
      opened: () => count,
      release(prefix: string) { loopReleased.push(`release:${prefix}`); },
      open(_srcs: string[], _o: { title: string; loop?: boolean; onState(s: PlayState): void }) {
        count++;
        return { play: vi.fn(), pause: vi.fn(), stop: vi.fn() };
      },
    };
    const onLoopRelease = vi.fn();
    const np = makeNowPlaying(fakeAudio, undefined, { onLoopRelease });

    // Library loop: release and onLoopRelease both fire on stop
    const allJob: PlayJob = {
      id: "all", title: "Neville", route: "/library", empty: "",
      prepare: async (): Promise<Prepared> => ({
        clips: ["a.mp3", "gap.wav"], loop: true,
        at: (i) => ({ title: `T${i}`, position: i + 1, total: 1, itemId: `m${i}` }),
      }),
    };
    await np.play(allJob);
    expect(onLoopRelease).not.toHaveBeenCalled();
    np.stop();
    expect(loopReleased).toEqual(["release:player-loop-"]);
    expect(onLoopRelease).toHaveBeenCalledOnce();

    // Single job: neither release nor onLoopRelease fire
    const singleJob: PlayJob = {
      id: "m1", title: "Calm", route: "/player/m1", empty: "",
      prepare: async (): Promise<Prepared> => ({
        clips: ["a.mp3"], loop: false,
        at: () => ({ title: "Calm", position: 1, total: 1, itemId: "m1" }),
      }),
    };
    await np.play(singleJob);
    np.stop();
    expect(loopReleased).toEqual(["release:player-loop-"]); // unchanged
    expect(onLoopRelease).toHaveBeenCalledOnce(); // unchanged
  });
});

// ── AT-2: a clip in use by an open session is not revoked ─────────────

describe("#159 AT-2: in-use clips are deferred, not revoked", () => {
  it("defers revocation of a clip the open session uses", async () => {
    const audio = await loadSeam();
    const url0 = await audio.keep("player-loop-0-", "http://example.com/a.wav");

    const session = audio.open([url0], { title: "t", onState: () => {} });
    session.play();

    audio.release("player-loop-");
    expect(revoked.has(url0)).toBe(false);

    session.stop();
    expect(revoked.has(url0)).toBe(true);
  });
});

// ── AT-3: cancellation guard in copies.ts ─────────────────────────────

describe("#159 AT-3: quick All→Off→All — cancellation guard prevents stale writes", () => {
  it("gone() check prevents keep() after cancellation", async () => {
    // Call libraryRecordings() directly by mocking its dependencies with vi.doMock(),
    // which is compatible with the per-test vi.resetModules() pattern used here.
    // gone() is false at m1's outer-loop check (before audioUri fires) and true once
    // audioUri resolves — so the inOrder pre-keep guard blocks keep() entirely.
    let keepCallCount = 0;
    let seenAudioUri = false;
    vi.doMock("@/native/src/seams/audio", () => ({
      audio: {
        keep: vi.fn(async (name: string, _src: string) => { keepCallCount++; return `blob:${name}`; }),
      },
    }));
    vi.doMock("@/native/src/seams/kv", () => ({ kv: {} }));
    vi.doMock("@/native/src/seams/library", () => ({
      library: {
        load: vi.fn(async () => ({
          manifestations: [
            { id: "m1", hasAudio: true, title: "T1" },
            { id: "m2", hasAudio: true, title: "T2" },
          ],
        })),
        audioUri: vi.fn(async (id: string) => { seenAudioUri = true; return `http://example.com/${id}.wav`; }),
      },
    }));
    vi.doMock("@/native/src/player/playlistOrder", () => ({
      applyOrder: (m: unknown[]) => m,
      readOrder: vi.fn(async () => null),
    }));

    const { libraryRecordings } = await import("@/native/src/player/copies");

    // gone() is false at the outer-loop check (seenAudioUri still false), then flips to
    // true once audioUri resolves — the inOrder pre-keep guard fires before keep().
    const gone = () => seenAudioUri;

    const results = await libraryRecordings(gone);

    expect(keepCallCount).toBe(0); // inner pre-keep guard blocked all keep() calls
    expect(results).toHaveLength(0);
  });

  it("calls release() when session is cancelled while keep() is in flight (post-keep guard)", async () => {
    // gone() is false when the inOrder callback starts (pre-keep check passes), but becomes
    // true after keep() resolves (session cancelled mid-fetch). release() must be called.
    let keepCallCount = 0;
    const releaseMock = vi.fn();
    vi.doMock("@/native/src/seams/audio", () => ({
      audio: {
        keep: vi.fn(async (name: string, _src: string) => { keepCallCount++; return `blob:${name}`; }),
        release: releaseMock,
      },
    }));
    vi.doMock("@/native/src/seams/kv", () => ({ kv: {} }));
    vi.doMock("@/native/src/seams/library", () => ({
      library: {
        load: vi.fn(async () => ({
          manifestations: [{ id: "m1", hasAudio: true, title: "T1" }],
        })),
        audioUri: vi.fn(async (id: string) => `http://example.com/${id}.wav`),
      },
    }));
    vi.doMock("@/native/src/player/playlistOrder", () => ({
      applyOrder: (m: unknown[]) => m,
      readOrder: vi.fn(async () => null),
    }));

    const { libraryRecordings } = await import("@/native/src/player/copies");

    // gone() returns false on the pre-keep check (keepCallCount=0) and true on the
    // post-keep check (keepCallCount=1 after keep() resolves).
    const gone = () => keepCallCount >= 1;

    const results = await libraryRecordings(gone);

    expect(releaseMock).toHaveBeenCalledWith("player-loop-0-");
    expect(results).toHaveLength(0);
  });
});
