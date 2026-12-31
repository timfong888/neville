// AT-811 criterion 1: on the phone, the position that moves the shown line arrives within 150 ms of the voice reaching it.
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

import { lineAt } from "@/lib/create";
import { audio } from "@/native/src/seams/audio.native";

afterEach(() => vi.useRealTimers());

describe("AT-811-1: line lag on the phone", () => {
  it("shows the second line within 150 ms of the voice starting it", async () => {
    vi.useFakeTimers();
    const onLine = vi.fn();
    const session = audio.open(["file:///cache/create.mp3"], {
      title: "Calm",
      onState: (st) => st.progress !== undefined && onLine(lineAt([0, 0.501], st.progress)),
    });
    session.play();
    await vi.advanceTimersByTimeAsync(5010 + 150);
    expect(onLine).toHaveBeenLastCalledWith(1);
    session.stop();
  });
});
