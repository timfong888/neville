// #153: audio must keep playing when the app goes to the background, on every screen that plays.
// These pin the seam's audio mode, the root layout configuring it at start, and what a session
// reports to its owner.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Listener = (s: Record<string, unknown>) => void;
const h = vi.hoisted(() => ({
  setAudioModeAsync: vi.fn(async (_m: unknown) => undefined),
  createAudioPlayer: vi.fn(),
  lists: [] as Array<{
    emit(s: Record<string, unknown>): void;
    play: ReturnType<typeof vi.fn>;
    pause: ReturnType<typeof vi.fn>;
    destroy: ReturnType<typeof vi.fn>;
    setActiveForLockScreen: ReturnType<typeof vi.fn>;
    clearLockScreenControls: ReturnType<typeof vi.fn>;
    sources: string[];
  }>,
  written: [] as string[],
}));

vi.mock("expo-audio", () => ({
  setAudioModeAsync: h.setAudioModeAsync,
  createAudioPlayer: h.createAudioPlayer,
  createAudioPlaylist: (o: { sources: string[] }) => {
    let l: Listener = () => undefined;
    const list = {
      sources: o.sources,
      currentIndex: 0,
      play: vi.fn(),
      pause: vi.fn(),
      destroy: vi.fn(),
      loop: "all",
      get trackCount() { return this.sources.length; },
      remove: vi.fn((i: number) => void list.sources.splice(i, 1)),
      add: vi.fn((src: string) => void list.sources.push(src)),
      setActiveForLockScreen: vi.fn(),
      clearLockScreenControls: vi.fn(),
      addListener: (_e: string, f: Listener) => ((l = f), { remove: vi.fn() }),
      emit: (s: Record<string, unknown>) => l({ isLoaded: true, currentIndex: 0, trackCount: 1, didJustFinish: false, ...s }),
    };
    h.lists.push(list);
    return list;
  },
}));
vi.mock("expo-file-system", () => ({
  Paths: { cache: "/cache" },
  File: class {
    exists = false;
    uri: string;
    constructor(_dir: string, name: string) {
      this.uri = `file:///cache/${name}`;
    }
    create() {}
    delete() {}
    write() {
      h.written.push(this.uri);
    }
  },
}));

import { AUDIO_MODE, audio } from "@/native/src/seams/audio.native";

beforeEach(() => {
  vi.clearAllMocks();
  h.lists.length = 0;
  h.written.length = 0;
});

describe("the seam's audio mode", () => {
  it("is background playback that does not mix", () => {
    expect(AUDIO_MODE).toEqual({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: "doNotMix" });
  });
  it("configure applies exactly that mode, once however often it is called", async () => {
    await audio.configure();
    await audio.configure();
    expect(h.setAudioModeAsync).toHaveBeenCalledTimes(1);
    expect(h.setAudioModeAsync).toHaveBeenCalledWith(AUDIO_MODE);
  });
  it("open puts the title on the lock screen", () => {
    audio.open(["file:///a.mp3"], { title: "Calm", onState: () => undefined });
    expect(h.lists[0].setActiveForLockScreen).toHaveBeenCalledWith(true, { title: "Calm", artist: "Neville" }, expect.anything());
  });
});

describe("the app starts the mode before any screen plays", () => {
  it("the root layout calls audio.configure", () => {
    const src = readFileSync("native/app/_layout.tsx", "utf8");
    expect(src).toMatch(/seams\/audio"/);
    expect(src).toMatch(/audio\.configure\(\)/);
  });
});

describe("a session on the phone", () => {
  const open = (onState = vi.fn()) => {
    const session = audio.open(["file:///a.mp3"], { title: "Calm", onState });
    session.play();
    return { session, onState, list: h.lists[0] };
  };
  it("uses the playlist, and never a player or a mode of its own", () => {
    const { list } = open();
    expect(h.createAudioPlayer).not.toHaveBeenCalled();
    expect(h.setAudioModeAsync).not.toHaveBeenCalled();
    expect(list.sources).toEqual(["file:///a.mp3"]);
    expect(list.play).toHaveBeenCalled();
  });
  it("puts the lock screen controls up again once playing starts, once", () => {
    const { list } = open();
    const set = list.setActiveForLockScreen;
    expect(set).toHaveBeenCalledTimes(1);
    list.emit({ playing: true });
    list.emit({ playing: true, currentTime: 1, duration: 10 });
    expect(set).toHaveBeenCalledTimes(2);
  });
  it("reports the position and then the end of the clip", () => {
    const { list, onState } = open();
    list.emit({ playing: true, currentTime: 5, duration: 10 });
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ progress: 0.5, ended: false }));
    list.emit({ playing: false, didJustFinish: true });
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ ended: true }));
  });
  it("reports a pause from outside (call, lock screen, another app) and its resume", () => {
    const { list, onState } = open();
    list.emit({ playing: true });
    list.emit({ playing: false });
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ playing: false, ended: false }));
    list.emit({ playing: true });
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ playing: true }));
  });
  it("reports a clip that cannot load", () => {
    vi.useFakeTimers();
    try {
      const { onState } = open();
      vi.advanceTimersByTime(8001);
      expect(onState).toHaveBeenCalledTimes(1);
      expect(onState).toHaveBeenCalledWith(expect.objectContaining({ failed: true }));
    } finally {
      vi.useRealTimers();
    }
  });
  it("stop frees the engine and clears the lock screen", () => {
    const { session, list } = open();
    session.stop();
    expect(list.destroy).toHaveBeenCalled();
    expect(list.clearLockScreenControls).toHaveBeenCalled();
  });
});

describe("native seam: requeue (#828)", () => {
  it("removes only the clips behind the current one, appends, and turns native looping off", () => {
    const session = audio.open(["a", "gap", "b", "gap"], { title: "t", loop: true, onState: () => undefined });
    const list = h.lists[h.lists.length - 1] as unknown as { sources: string[]; loop: string; pause: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> };
    session.requeue!(() => ["x"], false);
    expect(list.sources).toEqual(["a", "x"]);
    expect(list.remove.mock.calls.every(([i]) => (i as number) > 0)).toBe(true);
    expect(list.loop).toBe("none");
    expect(list.pause).not.toHaveBeenCalled();
  });

  it("with loop, leaves the engine's own playlist loop on", () => {
    const session = audio.open(["a", "gap"], { title: "t", onState: () => undefined });
    const list = h.lists[h.lists.length - 1] as unknown as { loop: string };
    session.requeue!(() => ["x"], true);
    expect(list.loop).toBe("all");
  });
});
