import { sendFileToWatch } from "watch-connectivity";
import { syncToWatch, _resetInflight, WatchSyncRecord } from "../watchSync";

// virtual: true because watch-connectivity is a local native module that only
// exists on the spike branch (PR 665); this PR adds the guard layer independently.
jest.mock(
  "watch-connectivity",
  () => ({ sendFileToWatch: jest.fn().mockReturnValue(true) }),
  { virtual: true }
);

const sendFile = sendFileToWatch as jest.Mock;

beforeEach(() => {
  sendFile.mockClear();
  _resetInflight();
});

const ONE_FILE: WatchSyncRecord[] = [
  { id: "r1", fileUri: "file:///recordings/session-1.m4a" },
];

describe("syncToWatch — in-flight guard", () => {
  it("transfers each pending file once on a single call", async () => {
    await syncToWatch(async () => ONE_FILE);
    expect(sendFile).toHaveBeenCalledTimes(1);
    expect(sendFile).toHaveBeenCalledWith("file:///recordings/session-1.m4a");
  });

  it("coalesces two concurrent calls — transfers each file at most once", async () => {
    // Use a deferred promise so the first call is suspended at getPending(),
    // giving the second call time to observe the in-flight flag.
    let resolve!: (v: WatchSyncRecord[]) => void;
    const deferred = new Promise<WatchSyncRecord[]>((r) => { resolve = r; });

    // Start both calls in the same tick before any await resolves.
    const p1 = syncToWatch(() => deferred);
    const p2 = syncToWatch(() => deferred); // sees _inFlight = true, returns

    // Unblock the first call.
    resolve(ONE_FILE);
    await Promise.all([p1, p2]);

    expect(sendFile).toHaveBeenCalledTimes(1);
    expect(sendFile).toHaveBeenCalledWith("file:///recordings/session-1.m4a");
  });

  it("coalesces five concurrent calls — transfers each file at most once", async () => {
    let resolve!: (v: WatchSyncRecord[]) => void;
    const deferred = new Promise<WatchSyncRecord[]>((r) => { resolve = r; });

    const calls = Array.from({ length: 5 }, () => syncToWatch(() => deferred));
    resolve(ONE_FILE);
    await Promise.all(calls);

    expect(sendFile).toHaveBeenCalledTimes(1);
  });

  it("allows a second sync after the first completes", async () => {
    await syncToWatch(async () => ONE_FILE);
    await syncToWatch(async () => ONE_FILE);
    expect(sendFile).toHaveBeenCalledTimes(2);
  });

  it("transfers nothing when getPending returns empty", async () => {
    await syncToWatch(async () => []);
    expect(sendFile).not.toHaveBeenCalled();
  });

  it("transfers each file in a multi-file batch once", async () => {
    const files: WatchSyncRecord[] = [
      { id: "r1", fileUri: "file:///recordings/a.m4a" },
      { id: "r2", fileUri: "file:///recordings/b.m4a" },
    ];
    await syncToWatch(async () => files);
    expect(sendFile).toHaveBeenCalledTimes(2);
    expect(sendFile).toHaveBeenCalledWith("file:///recordings/a.m4a");
    expect(sendFile).toHaveBeenCalledWith("file:///recordings/b.m4a");
  });
});
