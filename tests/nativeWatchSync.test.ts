// Tests for the in-flight guard added to syncToWatch in native/src/watchSync.ts.
// Placed under tests/ so the root Vitest "native" project discovers them in CI
// (see vitest.config.ts: native includes "tests/native*.test.ts").

import { beforeEach, describe, expect, it, vi } from "vitest";

const UNSUPPORTED = {
  supported: false, activated: false, paired: false, installed: false,
  reachable: false, pending: 0, pendingFiles: [], finished: [],
};

const ACTIVE = {
  supported: true, activated: true, paired: true, installed: true,
  reachable: true, pending: 0,
  pendingFiles: ["watch-music-night-tide.mp3", "watch-music-morning-light.mp3", "watch-music-rise.mp3"],
  finished: [],
};

const ONE_RECORDING = {
  manifestations: [{ id: "r1", title: "Session 1", hasAudio: true, updatedAt: 1000 }],
  playlists: [],
};

vi.mock("watch-connectivity", () => ({
  getWatchState: vi.fn().mockReturnValue(UNSUPPORTED),
  sendFileToWatch: vi.fn().mockReturnValue(false),
  sendUserInfoToWatch: vi.fn().mockReturnValue(true),
  onWatchStateChange: vi.fn().mockReturnValue(() => {}),
}));

vi.mock("@/native/src/player/watchMusicFile", () => ({
  watchMusicFile: vi.fn(),
}));

vi.mock("@/native/src/player/musicStore", () => ({
  MUSIC_ENABLED: true,
  musicStore: { read: vi.fn().mockResolvedValue({ choice: "none", volume: 0.6 }) },
}));

vi.mock("@/native/src/seams/library", () => ({
  library: {
    load: vi.fn(),
    audioUri: vi.fn().mockResolvedValue("file:///recordings/session-1.m4a"),
    subscribe: vi.fn().mockReturnValue(() => {}),
  },
}));

vi.mock("@/native/src/seams/kv", () => ({
  kv: {
    get: vi.fn().mockResolvedValue(null),
    set: vi.fn().mockResolvedValue(true),
    remove: vi.fn().mockResolvedValue(undefined),
  },
}));

// Import after vi.mock so the hoisted mocks are in place.
const { syncToWatch, _resetInflight } = await import("@/native/src/watchSync");
const watchConn = await import("watch-connectivity");
const lib = await import("@/native/src/seams/library");

const mockGetState = watchConn.getWatchState as ReturnType<typeof vi.fn>;
const mockSendFile = watchConn.sendFileToWatch as ReturnType<typeof vi.fn>;
const mockLoad = (lib.library as { load: ReturnType<typeof vi.fn> }).load;

beforeEach(() => {
  mockSendFile.mockClear().mockReturnValue(true);
  mockGetState.mockReturnValue(ACTIVE);
  mockLoad.mockResolvedValue(ONE_RECORDING);
  _resetInflight();
});

describe("syncToWatch — in-flight guard (nativeWatchSync Vitest)", () => {
  it("sends the file once on a single call", async () => {
    await syncToWatch();
    expect(mockSendFile).toHaveBeenCalledTimes(1);
    expect(mockSendFile).toHaveBeenCalledWith(
      "file:///recordings/session-1.m4a",
      expect.objectContaining({ id: "r1", title: "Session 1" })
    );
  });

  it("coalesces two concurrent calls — sends at most once", async () => {
    // Defer library.load() so the first call is suspended mid-flight,
    // giving the second call time to observe _inFlight = true.
    let resolveLoad!: (v: typeof ONE_RECORDING) => void;
    const deferred = new Promise<typeof ONE_RECORDING>((r) => { resolveLoad = r; });
    mockLoad.mockReturnValueOnce(deferred);

    const p1 = syncToWatch();
    const p2 = syncToWatch(); // sees _inFlight = true, returns early

    resolveLoad(ONE_RECORDING);
    await Promise.all([p1, p2]);

    expect(mockSendFile).toHaveBeenCalledTimes(1);
  });

  it("coalesces five concurrent calls — sends at most once", async () => {
    let resolveLoad!: (v: typeof ONE_RECORDING) => void;
    const deferred = new Promise<typeof ONE_RECORDING>((r) => { resolveLoad = r; });
    mockLoad.mockReturnValueOnce(deferred);

    const calls = Array.from({ length: 5 }, () => syncToWatch());
    resolveLoad(ONE_RECORDING);
    await Promise.all(calls);

    expect(mockSendFile).toHaveBeenCalledTimes(1);
  });

  it("allows a second sync after the first completes", async () => {
    await syncToWatch();
    await syncToWatch();
    expect(mockSendFile).toHaveBeenCalledTimes(2);
  });

  it("sends nothing when the library is empty", async () => {
    mockLoad.mockResolvedValueOnce({ manifestations: [], playlists: [] });
    await syncToWatch();
    expect(mockSendFile).not.toHaveBeenCalled();
  });

  it("drains a force call that arrived while in-flight", async () => {
    let resolveLoad!: (v: typeof ONE_RECORDING) => void;
    const deferred = new Promise<typeof ONE_RECORDING>((r) => { resolveLoad = r; });
    mockLoad.mockReturnValueOnce(deferred);

    const p1 = syncToWatch(false); // starts, suspends at library.load()
    const p2 = syncToWatch(true);  // force call arrives while in-flight — must not be dropped

    resolveLoad(ONE_RECORDING);
    await Promise.all([p1, p2]);
    // Let the pending-force drain (it fires in a void .catch chain after finally)
    await new Promise((r) => setTimeout(r, 0));

    // sendFile called once for the initial call + once for the drained force call
    expect(mockSendFile).toHaveBeenCalledTimes(2);
  });
});
