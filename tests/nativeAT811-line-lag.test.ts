// AT-811 criterion 1: on the phone, the shown line changes within 150 ms of the voice starting it.
import { afterEach, describe, expect, it, vi } from "vitest";

type Status = Record<string, unknown>;

// A phone engine that reports the position only as often as it is asked to.
vi.mock("expo-audio", () => ({
  setAudioModeAsync: vi.fn().mockResolvedValue(undefined),
  createAudioPlayer: vi.fn(),
  createAudioPlaylist: ({ updateInterval }: { updateInterval: number }) => {
    let listener: (s: Status) => void = () => undefined;
    let timer: ReturnType<typeof setInterval>;
    return {
      currentIndex: 0,
      play: () => {
        const from = Date.now();
        timer = setInterval(
          () => listener({ isLoaded: true, playing: true, currentIndex: 0, trackCount: 1, duration: 10, currentTime: (Date.now() - from) / 1000 }),
          updateInterval,
        );
      },
      pause: () => clearInterval(timer),
      destroy: () => clearInterval(timer),
      setActiveForLockScreen: vi.fn(),
      clearLockScreenControls: vi.fn(),
      addListener: (_e: string, f: (s: Status) => void) => ((listener = f), { remove: vi.fn() }),
    };
  },
}));
vi.mock("expo-file-system", () => ({
  Paths: { cache: "/cache" },
  File: class {
    exists = false;
    uri = "file:///cache/create.mp3";
    create() {}
    delete() {}
    write() {}
  },
}));
vi.mock("@/native/src/seams/audio", async () => await import("@/native/src/seams/audio.native"));

import { play } from "@/native/src/create/playback";

afterEach(() => vi.useRealTimers());

describe("AT-811-1: line lag on the phone", () => {
  it("shows the second line within 150 ms of the voice starting it", async () => {
    vi.useFakeTimers();
    const onLine = vi.fn();
    const handle = play(
      { lines: ["a", "b"], title: "Calm", note: "", recording: { audio: new ArrayBuffer(8), mime: "audio/mpeg", voiceId: "v", voiceName: "V", starts: [0, 0.501] } },
      { onLine, onEnd: vi.fn(), onError: vi.fn(), onPlaying: vi.fn() },
    );
    await vi.advanceTimersByTimeAsync(5010 + 150);
    expect(onLine).toHaveBeenLastCalledWith(1);
    handle.stop();
  });
});
