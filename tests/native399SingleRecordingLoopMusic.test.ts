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

// ── job factories ─────────────────────────────────────────────────────────────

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

/** Multi-recording playlist job: clips=[r1, gap, r2, gap], loop=true, music=true */
function multiRecordingJob(): PlayJob {
  return {
    id: "all", title: "Neville", route: "/library", empty: "",
    prepare: async (): Promise<Prepared> => ({
      clips: ["r1.mp3", "gap.wav", "r2.mp3", "gap.wav"], loop: true, music: true,
      at: (i) => ({ title: "T", position: i + 1, total: 2, itemId: `id${i}` }),
    }),
  };
}

const targetTrack = (): Track => ({ id: "night-tide" as const, src: "night-tide.mp3", volume: 0.3 });
const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };

// ── per-test rig ──────────────────────────────────────────────────────────────
// Builds the full music+audio rig in one place: creates the fake MusicEngine whose
// loads resolve on demand, wires a fake AudioSeam that lets tests emit PlayState
// events, starts nowPlaying, and waits for the initial music load to settle.

type FakeMusicHandle = MusicHandle & {
  play: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>; setVolume: ReturnType<typeof vi.fn>;
  fade: ReturnType<typeof vi.fn>; fadePause: ReturnType<typeof vi.fn>;
  fadeResume: ReturnType<typeof vi.fn>;
};

async function buildRig(job: PlayJob) {
  // — music engine: loads resolve when the caller calls resolveLoad(n) —
  const handles: FakeMusicHandle[] = [];
  const pending: Array<{ resolve(): void }> = [];
  const engine: MusicEngine = {
    load: () => new Promise<MusicHandle>((ok) => {
      const h: FakeMusicHandle = {
        play: vi.fn(), pause: vi.fn(), remove: vi.fn(), setVolume: vi.fn(),
        fade: vi.fn(), fadePause: vi.fn(), fadeResume: vi.fn(),
      };
      handles.push(h);
      pending.push({ resolve: () => ok(h) });
    }),
  };
  const resolveLoad = async (n: number) => {
    pending[n].resolve();
    await Promise.resolve(); await Promise.resolve();
  };

  // — audio seam: captures the onState callback so tests can emit PlayState events —
  let onState: ((s: PlayState) => void) | null = null;
  let sessionCount = 0;
  const audioSession = { play: vi.fn(), pause: vi.fn(), stop: vi.fn() };
  const seam: Pick<AudioSeam, "configure" | "open" | "opened" | "release"> = {
    configure: async () => {},
    opened: () => sessionCount,
    release() {},
    open(_srcs, o) { sessionCount++; onState = o.onState; return audioSession; },
  };
  const emit = (s: Partial<PlayState> & { playing: boolean }) =>
    onState?.({ index: 0, ended: false, ...s });

  // — wire nowPlaying, set music target, start playback —
  const mp = makeMusicPlayer(engine);
  const np = makeNowPlaying(seam, mp);
  mp.setTarget(targetTrack());
  void np.play(job);
  await flush();
  await resolveLoad(0);

  return { mp, emit, firstHandle: handles[0] };
}

// ── issue-399 regression tests ───────────────────────────────────────────────

describe("issue 399: single-recording loop — music must not gap at loop point", () => {
  beforeEach(() => { vi.useFakeTimers(); });

  // The core regression: expo-audio emits {playing:false, didJustFinish:true} on the last
  // clip of a looping playlist, without a subsequent {playing:false, index:0} event.
  // PlayState.loopWrap=true tells nowPlaying.ts this is a wrap, not a user pause.
  it.each([
    {
      desc: "single-recording (clips=[rec,gap])",
      getJob: singleRecordingJob,
      preEmits: [{ playing: true, index: 0 }, { playing: true, index: 1 }],
      lastIndex: 1,
    },
    {
      desc: "multi-recording playlist (clips=[r1,gap,r2,gap])",
      getJob: multiRecordingJob,
      preEmits: [{ playing: true, index: 3 }],
      lastIndex: 3,
    },
  ])("loopWrap=true on last clip of $desc does not pause music", async ({ getJob, preEmits, lastIndex }) => {
    const rig = await buildRig(getJob());
    for (const e of preEmits) rig.emit(e);
    // Loop-wrap: last clip ended, playlist loops back — loopWrap=true suppresses the 50 ms timer.
    rig.emit({ playing: false, index: lastIndex, loopWrap: true });
    await vi.advanceTimersByTimeAsync(100);
    expect(rig.firstHandle.fadePause).not.toHaveBeenCalled();
    expect(rig.mp.view().active).toBe(true);
    // Voice restarts at index 0 — music still active, no gap.
    rig.emit({ playing: true, index: 0 });
    expect(rig.mp.view().active).toBe(true);
  });

  // Sanity: a real external pause (no loopWrap) still pauses music after 50 ms.
  it("a real external pause (loopWrap absent) still pauses music after 50 ms", async () => {
    const rig = await buildRig(singleRecordingJob());
    rig.emit({ playing: true, index: 0 });
    // Lock-screen pause: playing=false, same index, no loopWrap.
    rig.emit({ playing: false, index: 0 });
    expect(rig.firstHandle.fadePause).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(51);
    expect(rig.firstHandle.fadePause).toHaveBeenCalledWith(0.4);
  });
});
