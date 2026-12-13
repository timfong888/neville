// Regression test for issue 399 (re-opened): music gap at loop point for a single recording.
//
// Root cause (regressing commit 9772e83 "509 PR2"):
//   The PR-400 fix added `isPlaylistWrap` in audio.native.ts to skip music-bed pause when
//   expo-audio emits {didJustFinish:true, playing:false} on the last clip of a looping playlist.
//   The 509-PR2 refactor moved all music lifecycle to nowPlaying.ts but did NOT carry the
//   didJustFinish guard forward — only the index-change guard was ported.
//
// Failure scenario (build 213, single recording loop):
//   expo-audio emits {playing:false, index:1, didJustFinish:true} at the loop point.
//   No intermediate {playing:false, index:0} event arrives (single-recording wrap behaviour).
//   The 50 ms nowPlaying timer fires → mc.pause() → audible gap before voice restarts.
//
// The fix: add `loopWrap?: boolean` to PlayState; audio.native.ts sets it when
//   didJustFinish && loop; nowPlaying.ts skips the 50 ms timer when loopWrap is true.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("expo-audio", () => ({
  setAudioModeAsync: vi.fn(async () => undefined),
  createAudioPlayer: vi.fn(),
  createAudioPlaylist: vi.fn(),
}));
vi.mock("expo-file-system", () => ({
  Paths: { cache: "/cache" },
  File: class {
    exists = false; uri: string;
    constructor(_d: string, name: string) { this.uri = `file:///cache/${name}`; }
    create() {} delete() {} write() {}
  },
}));

import type { MusicEngine, MusicHandle, Track } from "@/native/src/player/musicPlayer";
import { makeMusicPlayer } from "@/native/src/player/musicPlayer";
import type { PlayJob, Prepared } from "@/native/src/player/nowPlaying";
import { makeNowPlaying } from "@/native/src/player/nowPlaying";
import type { AudioSeam, PlayState } from "@/native/src/seams/types";

afterEach(() => { vi.useRealTimers(); });

// ── helpers ──────────────────────────────────────────────────────────────────

type FakeMusicHandle = MusicHandle & {
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
  setVolume: ReturnType<typeof vi.fn>;
  fade: ReturnType<typeof vi.fn>;
  fadePause: ReturnType<typeof vi.fn>;
  fadeResume: ReturnType<typeof vi.fn>;
};

function rigMusic() {
  const made: FakeMusicHandle[] = [];
  const waiting: Array<{ ok(): void }> = [];
  const engine: MusicEngine = {
    load: () =>
      new Promise<MusicHandle>((resolve) => {
        const h: FakeMusicHandle = {
          play: vi.fn(), pause: vi.fn(), remove: vi.fn(), setVolume: vi.fn(),
          fade: vi.fn(), fadePause: vi.fn(), fadeResume: vi.fn(),
        };
        made.push(h);
        waiting.push({ ok: () => resolve(h) });
      }),
  };
  const finish = async (n: number) => {
    waiting[n].ok();
    await Promise.resolve(); await Promise.resolve();
  };
  return { engine, made, waiting, finish };
}

function fakeAudioSeam() {
  let onState: ((s: PlayState) => void) | null = null;
  let opened = 0;
  const session = { play: vi.fn(), pause: vi.fn(), stop: vi.fn() };
  const seam: Pick<AudioSeam, "configure" | "open" | "opened"> = {
    configure: async () => {},
    opened: () => opened,
    open(_srcs, o) { opened++; onState = o.onState; return session; },
  };
  const emit = (s: Partial<PlayState> & { playing: boolean }) =>
    onState?.({ index: 0, ended: false, ...s });
  return { seam, emit, session };
}

/** Single-recording loop job: clips=[recording, gap], loop=true, music=true */
function singleRecordingJob(): PlayJob {
  return {
    id: "one", title: "Neville", route: "/player/1", empty: "",
    prepare: async (): Promise<Prepared> => ({
      clips: ["rec.mp3", "gap.wav"], loop: true, music: true,
      at: (i) => ({ title: "Calm", position: (i % 2) + 1, total: 1, itemId: "id1" }),
    }),
  };
}

const track = (): Track => ({ id: "night-tide" as const, src: "night-tide.mp3", volume: 0.3 });
const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };

// ── issue-399 regression tests ───────────────────────────────────────────────

describe("issue 399: single-recording loop — music must not gap at loop point", () => {
  // The core regression: expo-audio emits {playing:false, didJustFinish:true} on the last
  // clip of a looping playlist, without a subsequent {playing:false, index:0} event.
  // PlayState.loopWrap=true tells nowPlaying.ts this is a wrap, not a user pause.
  it("loopWrap=true on last clip does not start the 50 ms pause timer", async () => {
    vi.useFakeTimers();
    const r = rigMusic();
    const f = fakeAudioSeam();
    const mp = makeMusicPlayer(r.engine);
    const np = makeNowPlaying(f.seam, mp);
    mp.setTarget(track());
    void np.play(singleRecordingJob());
    await flush();
    await r.finish(0); // music loaded and started

    // Voice on the recording (index 0).
    f.emit({ playing: true, index: 0 });
    // Gap plays (index 1 — last clip).
    f.emit({ playing: true, index: 1 });
    // Loop-wrap event: gap ended, playlist looping back. expo-audio emits didJustFinish=true
    // on the same index with playing=false BEFORE the next playing=true at index 0.
    // audio.native.ts translates this to loopWrap:true in PlayState.
    f.emit({ playing: false, index: 1, loopWrap: true });

    // Advance well past the 50 ms window — no timer should have been armed.
    await vi.advanceTimersByTimeAsync(100);

    expect(r.made[0].fadePause).not.toHaveBeenCalled();
    expect(r.made[0].pause).not.toHaveBeenCalled();
    expect(mp.view().active).toBe(true);

    // Voice restarts (index 0) — still no pause, music still active.
    f.emit({ playing: true, index: 0 });
    expect(r.made[0].fadePause).not.toHaveBeenCalled();
    expect(mp.view().active).toBe(true);
  });

  // A playlist wrap (multi-recording) with the same didJustFinish pattern also must not gap.
  it("loopWrap=true on last clip of multi-recording playlist does not pause music", async () => {
    vi.useFakeTimers();
    const r = rigMusic();
    const f = fakeAudioSeam();
    const mp = makeMusicPlayer(r.engine);
    const np = makeNowPlaying(f.seam, mp);
    mp.setTarget(track());
    // Playlist with 4 clips [r1, gap, r2, gap], loop=true.
    void np.play({
      id: "all", title: "Neville", route: "/library", empty: "",
      prepare: async (): Promise<Prepared> => ({
        clips: ["r1.mp3", "gap.wav", "r2.mp3", "gap.wav"], loop: true, music: true,
        at: (i) => ({ title: "T", position: i + 1, total: 2, itemId: `id${i}` }),
      }),
    });
    await flush();
    await r.finish(0);

    // Voice cycles through recordings; last clip is gap at index 3.
    f.emit({ playing: true, index: 3 });
    // Playlist-wrap: last gap ended, looping back.
    f.emit({ playing: false, index: 3, loopWrap: true });
    await vi.advanceTimersByTimeAsync(100);

    expect(r.made[0].fadePause).not.toHaveBeenCalled();
    expect(mp.view().active).toBe(true);

    // Playlist restarts at index 0.
    f.emit({ playing: true, index: 0 });
    expect(r.made[0].fadePause).not.toHaveBeenCalled();
    expect(mp.view().active).toBe(true);
  });

  // Sanity: a real external pause (no loopWrap) still pauses music after 50 ms.
  it("a real external pause (loopWrap absent) still pauses music after 50 ms", async () => {
    vi.useFakeTimers();
    const r = rigMusic();
    const f = fakeAudioSeam();
    const mp = makeMusicPlayer(r.engine);
    const np = makeNowPlaying(f.seam, mp);
    mp.setTarget(track());
    void np.play(singleRecordingJob());
    await flush();
    await r.finish(0);

    f.emit({ playing: true, index: 0 });
    // Lock-screen pause: playing=false, same index, no loopWrap.
    f.emit({ playing: false, index: 0 });
    expect(r.made[0].fadePause).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(51);
    expect(r.made[0].fadePause).toHaveBeenCalledWith(0.4);
  });
});
