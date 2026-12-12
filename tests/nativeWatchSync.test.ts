// Tests for the in-flight guard in syncToWatch.
// Placed under tests/ so the root Vitest "native" project discovers them in CI
// (see vitest.config.ts: native includes "tests/native*.test.ts").
//
// Addresses PR 665 review finding discussion_r4900552588: tests in
// native/src/__tests__/ are not discovered by the root Vitest config.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WatchSyncRecord } from "@/native/src/watchSync";

// watch-connectivity is a local native iOS module that only resolves after
// PR 665 (spike) merges.  virtual: true lets Vitest mock it without a real file.
vi.mock(
  "watch-connectivity",
  () => ({ sendFileToWatch: vi.fn().mockReturnValue(true) }),
  { virtual: true }
);

// Import after vi.mock so the hoisted mock is in place.
const { syncToWatch, _resetInflight } = await import("@/native/src/watchSync");
const { sendFileToWatch } = await import("watch-connectivity");
const sendFile = sendFileToWatch as ReturnType<typeof vi.fn>;

beforeEach(() => {
  sendFile.mockClear();
  _resetInflight();
});

const ONE_FILE: WatchSyncRecord[] = [
  { id: "r1", fileUri: "file:///recordings/session-1.m4a" },
];

describe("syncToWatch — in-flight guard (nativeWatchSync Vitest)", () => {
  it("transfers each pending file once on a single call", async () => {
    await syncToWatch(async () => ONE_FILE);
    expect(sendFile).toHaveBeenCalledTimes(1);
    expect(sendFile).toHaveBeenCalledWith("file:///recordings/session-1.m4a");
  });

  it("coalesces two concurrent calls — transfers each file at most once", async () => {
    let resolve!: (v: WatchSyncRecord[]) => void;
    const deferred = new Promise<WatchSyncRecord[]>((r) => { resolve = r; });

    // Both calls start in the same tick before any await resolves.
    const p1 = syncToWatch(() => deferred);
    const p2 = syncToWatch(() => deferred); // sees _inFlight = true, returns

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
