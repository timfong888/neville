// Tests for the in-flight guard added to syncToWatch in native/src/watchSync.ts.
// Mocks the three seams (watch-connectivity, library, kv) so the guard logic
// can be exercised without a native iOS build.

import { getWatchState, sendFileToWatch } from "watch-connectivity";
import type { Library } from "@/lib/library/model";
import { syncToWatch, _resetInflight } from "../watchSync";

jest.mock("watch-connectivity", () => ({
  getWatchState: jest.fn(),
  sendFileToWatch: jest.fn().mockReturnValue(true),
  onWatchStateChange: jest.fn().mockReturnValue(() => {}),
}));

jest.mock("../seams/library", () => ({
  library: {
    load: jest.fn(),
    audioUri: jest.fn().mockResolvedValue("file:///recordings/session-1.m4a"),
    subscribe: jest.fn().mockReturnValue(() => {}),
  },
}));

jest.mock("../seams/kv", () => ({
  kv: {
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue(true),
    remove: jest.fn().mockResolvedValue(undefined),
  },
}));

import { library } from "../seams/library";

const mockGetWatchState = getWatchState as jest.Mock;
const mockSendFile = sendFileToWatch as jest.Mock;
const mockLoad = (library as jest.Mocked<typeof library>).load;

const ACTIVE_STATE = {
  supported: true,
  activated: true,
  paired: true,
  installed: true,
  reachable: true,
  pending: 0,
  pendingFiles: [],
  finished: [],
};

const ONE_RECORDING = {
  manifestations: [
    { id: "r1", title: "Session 1", hasAudio: true, updatedAt: 1000 },
  ],
  playlists: [],
} as unknown as Library;

beforeEach(() => {
  mockSendFile.mockClear();
  mockGetWatchState.mockReturnValue(ACTIVE_STATE);
  mockLoad.mockResolvedValue(ONE_RECORDING);
  _resetInflight();
});

describe("syncToWatch — in-flight guard", () => {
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
    let resolveLoad!: (v: Library) => void;
    const deferred = new Promise<Library>((r) => { resolveLoad = r; });
    mockLoad.mockReturnValueOnce(deferred);

    const p1 = syncToWatch();
    const p2 = syncToWatch(); // sees _inFlight = true, returns early

    resolveLoad(ONE_RECORDING);
    await Promise.all([p1, p2]);

    expect(mockSendFile).toHaveBeenCalledTimes(1);
  });

  it("coalesces five concurrent calls — sends at most once", async () => {
    let resolveLoad!: (v: Library) => void;
    const deferred = new Promise<Library>((r) => { resolveLoad = r; });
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
    mockLoad.mockResolvedValueOnce({ manifestations: [], playlists: [] } as unknown as Library);
    await syncToWatch();
    expect(mockSendFile).not.toHaveBeenCalled();
  });
});
