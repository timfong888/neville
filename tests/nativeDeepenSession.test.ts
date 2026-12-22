/**
 * Tests for deepenSession.ts and saveRecovery.ts (issue #672).
 *
 * P1a: retryDeepen reuses the original attemptId so a double-charge cannot occur
 *      when a retry follows an uncertain (timeout/5xx) failure.
 * save-on-leave: library.save() is called even if the user navigates away before
 *      the request completes — the recording appears in Library without the user
 *      staying on the wait screen.
 * P1 durable (PR #674): the paid result is written to the device's pending store
 *      before the first save attempt and replayed on the next launch, so an app
 *      restart after a failed save cannot lose it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { library } from "@/native/src/seams/library";

// ── deep mocks ────────────────────────────────────────────────────────────────

const apiDeepen = vi.fn();
vi.mock("@/native/src/api", () => ({
  api: { deepen: (...args: unknown[]) => apiDeepen(...args) },
}));

// get() answers as a library that holds exactly what save() stored: an id whose save() call
// resolved is held with its recording, any other id is not there. A test plays the web's
// script-only save by making get() answer hasAudio: false, and an edited item by answering with
// its own record.
const { heldByLibrary } = vi.hoisted(() => ({
  heldByLibrary: (save: { mock: { calls: unknown[][]; settledResults: { type: string }[] } }, id: string) =>
    save.mock.calls.some(([m], i) => (m as { id: string }).id === id && save.mock.settledResults[i]?.type === "fulfilled"),
}));
vi.mock("@/native/src/seams/library", () => {
  const save = vi.fn().mockResolvedValue(undefined);
  const get = vi.fn(async (id: string) => (heldByLibrary(save, id) ? { id, hasAudio: true } : null));
  return { library: { save, get } };
});

// The device's pending store, in memory. vi.hoisted keeps one instance across vi.resetModules(),
// which is what lets a test play an "app restart": module memory goes, the store stays.
const { fakeStore } = vi.hoisted(() => {
  const items = new Map<string, { variation: { id: string }; bytes: Uint8Array; mime: string }>();
  const fakeStore = {
    items,
    put: vi.fn(async (it: { variation: { id: string }; bytes: Uint8Array; mime: string }) => {
      items.set(it.variation.id, it);
    }),
    list: vi.fn(async () => [...items.values()]),
    remove: vi.fn(async (id: string) => {
      items.delete(id);
    }),
  };
  return { fakeStore };
});
vi.mock("@/native/src/seams/pendingStore", () => ({ pendingStore: fakeStore }));

vi.mock("@/lib/voices", () => ({
  resolveVoice: () => ({ id: "v1", name: "Voice 1" }),
  describeVoice: () => ({ id: "v1", name: "Voice 1" }),
}));

vi.mock("@/lib/api/client", () => ({
  ApiError: class ApiError extends Error {
    data: Record<string, unknown>;
    constructor(msg: string, data: Record<string, unknown> = {}) {
      super(msg);
      this.name = "ApiError";
      this.data = data;
    }
  },
}));

let attemptIdCounter = 0;
vi.mock("@/lib/attemptId", () => ({
  newAttemptId: () => `attempt-${++attemptIdCounter}`,
}));

// ── helpers ───────────────────────────────────────────────────────────────────

const TEST_PARAMS = {
  parentId: "m1",
  want: "I want peace",
  focus: "peace",
  name: "Tim",
  voiceId: "v1",
  durationMinutes: 5 as const,
};

const SUCCESS_RESPONSE = {
  id: "new-rec-1",
  title: "Peace",
  lines: ["I am at peace"],
  voiceId: "v1",
  focus: "peace",
  durationMinutes: 5 as const,
  audio: new ArrayBuffer(0),
  mime: "audio/mpeg" as const,
};

function flushPromises(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}

// ── setup / teardown ──────────────────────────────────────────────────────────

beforeEach(() => {
  attemptIdCounter = 0;
  apiDeepen.mockReset();
  vi.mocked(library.save).mockReset();
  vi.mocked(library.save).mockResolvedValue(undefined);
  vi.mocked(library.get).mockReset();
  vi.mocked(library.get).mockImplementation(async (id: string) => (heldByLibrary(vi.mocked(library.save), id) ? { id, hasAudio: true } : null) as never);
  // Reset implementations too: a test that makes put() reject must not leak into the next.
  fakeStore.items.clear();
  fakeStore.put.mockReset();
  fakeStore.put.mockImplementation(async (it) => { fakeStore.items.set(it.variation.id, it); });
  fakeStore.list.mockReset();
  fakeStore.list.mockImplementation(async () => [...fakeStore.items.values()]);
  fakeStore.remove.mockReset();
  fakeStore.remove.mockImplementation(async (id: string) => { fakeStore.items.delete(id); });
  vi.resetModules();
});

/** The whole bounded retry: attempts at 0 s, 1 s and 2 s. Fake timers only. */
const ALL_RETRIES_MS = 3_100;

afterEach(() => {
  vi.restoreAllMocks();
});

// ── P1a: attempt-ID reuse on retry ───────────────────────────────────────────

describe("P1a — retryDeepen reuses the original attemptId", () => {
  it("sends the same attemptId on retry as on the original startDeepen call", async () => {
    const capturedIds: string[] = [];
    apiDeepen.mockImplementation((_req: unknown, opts: { attemptId?: string } = {}) => {
      capturedIds.push(opts.attemptId ?? "");
      return Promise.reject(new Error("server error"));
    });

    const { startDeepen, retryDeepen } = await import("@/native/src/create/deepenSession");

    startDeepen(TEST_PARAMS);
    await flushPromises();

    retryDeepen();
    await flushPromises();

    expect(capturedIds).toHaveLength(2);
    expect(capturedIds[0]).toBeTruthy();
    expect(capturedIds[0]).toBe(capturedIds[1]);
  });

  it("generates a fresh attemptId on a new startDeepen after the previous one completes", async () => {
    const capturedIds: string[] = [];
    apiDeepen.mockImplementation((_req: unknown, opts: { attemptId?: string } = {}) => {
      capturedIds.push(opts.attemptId ?? "");
      return Promise.reject(new Error("server error"));
    });

    const { startDeepen } = await import("@/native/src/create/deepenSession");

    startDeepen(TEST_PARAMS);
    await flushPromises();

    startDeepen(TEST_PARAMS);
    await flushPromises();

    expect(capturedIds).toHaveLength(2);
    expect(capturedIds[0]).not.toBe(capturedIds[1]);
  });
});

// ── P1a-confirmed-refund: fresh ID after a confirmed credit refund ────────────

describe("P1a — retryDeepen mints a fresh ID after a confirmed refund", () => {
  it("sends a different attemptId on retry when creditReturned is true", async () => {
    const capturedIds: string[] = [];

    const { ApiError } = await import("@/lib/api/client");

    apiDeepen.mockImplementationOnce((_req: unknown, opts: { attemptId?: string } = {}) => {
      capturedIds.push(opts.attemptId ?? "");
      // Simulate confirmed refund from the server
      return Promise.reject(
        new (ApiError as new (msg: string, data: Record<string, unknown>) => InstanceType<typeof ApiError>)(
          "voice failed",
          { creditReturned: true },
        ),
      );
    });
    apiDeepen.mockImplementationOnce((_req: unknown, opts: { attemptId?: string } = {}) => {
      capturedIds.push(opts.attemptId ?? "");
      return Promise.reject(new Error("second fail"));
    });

    const { startDeepen, retryDeepen } = await import("@/native/src/create/deepenSession");

    startDeepen(TEST_PARAMS);
    await flushPromises();

    retryDeepen();
    await flushPromises();

    expect(capturedIds).toHaveLength(2);
    expect(capturedIds[0]).toBeTruthy();
    expect(capturedIds[1]).toBeTruthy();
    expect(capturedIds[0]).not.toBe(capturedIds[1]);
  });

  it("reuses the same attemptId on retry when creditReturned is false", async () => {
    const capturedIds: string[] = [];

    const { ApiError } = await import("@/lib/api/client");

    apiDeepen.mockImplementationOnce((_req: unknown, opts: { attemptId?: string } = {}) => {
      capturedIds.push(opts.attemptId ?? "");
      // Simulate a non-refund API error (network/server error, credit NOT returned)
      return Promise.reject(
        new (ApiError as new (msg: string, data: Record<string, unknown>) => InstanceType<typeof ApiError>)(
          "voice timeout",
          { creditReturned: false },
        ),
      );
    });
    apiDeepen.mockImplementationOnce((_req: unknown, opts: { attemptId?: string } = {}) => {
      capturedIds.push(opts.attemptId ?? "");
      return Promise.reject(new Error("second fail"));
    });

    const { startDeepen, retryDeepen } = await import("@/native/src/create/deepenSession");

    startDeepen(TEST_PARAMS);
    await flushPromises();

    retryDeepen();
    await flushPromises();

    expect(capturedIds).toHaveLength(2);
    expect(capturedIds[0]).toBeTruthy();
    expect(capturedIds[0]).toBe(capturedIds[1]);
  });
});

// ── P1-3: retryDeepen in-flight guard — second tap is blocked ────────────────

describe("P1-3 — retryDeepen synchronous guard prevents a double-tap from starting two requests", () => {
  it("two quick retryDeepen() calls produce one api call (P1-3)", async () => {
    apiDeepen.mockRejectedValue(new Error("fail"));

    const { startDeepen, retryDeepen } = await import("@/native/src/create/deepenSession");

    startDeepen(TEST_PARAMS);
    await flushPromises(); // first request fails; state: making=false, failedNote set

    // Synchronous double-tap: second call fires before React re-renders
    retryDeepen();
    retryDeepen();
    await flushPromises();

    // 1 for startDeepen + 1 for the single unblocked retry = 2 total
    expect(apiDeepen).toHaveBeenCalledTimes(2);
  });
});

// ── P1b: cancel resets state; in-flight result is saved silently ──────────────
//
// cancelDeepen does NOT abort the api.deepen fetch. The server does not observe an
// AbortSignal and may already have charged; aborting the fetch would lose that paid
// result. Instead, the run counter is incremented so the eventual response is handled
// by the `run !== mine` stale path, which saves silently.

describe("P1b — cancelDeepen resets state without aborting the in-flight request", () => {
  it("state resets to idle immediately after cancelDeepen", async () => {
    apiDeepen.mockImplementation(() => new Promise(() => {})); // never resolves

    const { startDeepen, cancelDeepen, getDeepenState } = await import("@/native/src/create/deepenSession");

    startDeepen(TEST_PARAMS);
    await flushPromises(); // API in flight

    cancelDeepen();
    expect(getDeepenState().making).toBe(false);
    expect(getDeepenState().failedNote).toBeNull();
  });

  it("when the stale request completes after cancelDeepen, library.save is called silently", async () => {
    const { library } = await import("@/native/src/seams/library");
    let resolveDeepen!: (value: unknown) => void;

    apiDeepen.mockImplementation(() => new Promise((resolve) => { resolveDeepen = resolve; }));

    const { startDeepen, cancelDeepen } = await import("@/native/src/create/deepenSession");

    startDeepen(TEST_PARAMS);
    await flushPromises();

    cancelDeepen(); // marks run as stale; does not abort the fetch

    // Simulate the server eventually responding after cancel
    resolveDeepen({
      id: "rec-after-cancel",
      title: "Stale",
      lines: [],
      voiceId: "v1",
      audio: new ArrayBuffer(0),
      mime: "audio/mp4",
      focus: "peace",
      durationMinutes: 5,
    });
    await flushPromises();

    // The paid result is saved silently — no credit lost
    expect(library.save).toHaveBeenCalled();
  });
});

// ── save-on-leave: recording saves even after the user navigates away ─────────

describe("save-on-leave — library.save() runs regardless of screen state", () => {
  it("saves the recording even if the user has already left (no cancel, request completes normally)", async () => {
    apiDeepen.mockResolvedValue(SUCCESS_RESPONSE);

    const { startDeepen, getDeepenState } = await import("@/native/src/create/deepenSession");

    startDeepen(TEST_PARAMS);
    await flushPromises();

    expect(vi.mocked(library.save)).toHaveBeenCalledOnce();
    expect(getDeepenState().savedId).toBe("new-rec-1");
  });
});

// ── P1c: save recovery — pending result retained on save failure ──────────────
//
// A save that fails every bounded attempt leaves the paid result on the device. Retry saves it
// again without a second API call.

describe("P1c — retryDeepen retries the save without a new API call after library.save fails", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("calls library.save again on retry but does not call api.deepen again", async () => {
    const { library } = await import("@/native/src/seams/library");

    apiDeepen.mockResolvedValueOnce({
      id: "rec1",
      title: "Test",
      lines: [],
      voiceId: "v1",
      audio: new ArrayBuffer(0),
      mime: "audio/mp4",
      focus: "peace",
      durationMinutes: 5,
    });
    (library.save as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("Storage full"));

    const { startDeepen, retryDeepen, getDeepenState } = await import("@/native/src/create/deepenSession");

    startDeepen(TEST_PARAMS);
    await vi.advanceTimersByTimeAsync(ALL_RETRIES_MS);

    expect(getDeepenState().failedNote).toBe("Storage full");
    expect(apiDeepen).toHaveBeenCalledTimes(1);
    expect(library.save).toHaveBeenCalledTimes(3);
    // The paid result waits on the device, not only in memory.
    expect(fakeStore.items.has("rec1")).toBe(true);

    // Retry — save now succeeds
    (library.save as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);

    retryDeepen();
    await vi.advanceTimersByTimeAsync(0);

    // No additional API call — save-only retry
    expect(apiDeepen).toHaveBeenCalledTimes(1);
    expect(getDeepenState().savedId).toBe("rec1");
    expect(getDeepenState().failedNote).toBeNull();
    expect(fakeStore.items.size).toBe(0);
  });

  it("a save that fails once and then succeeds needs no Retry at all", async () => {
    const { library } = await import("@/native/src/seams/library");

    apiDeepen.mockResolvedValueOnce({
      id: "rec-fixed-id",
      title: "Test",
      lines: [],
      voiceId: "v1",
      audio: new ArrayBuffer(0),
      mime: "audio/mp4",
      focus: "peace",
      durationMinutes: 5,
    });
    (library.save as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("disk error"));
    (library.save as ReturnType<typeof vi.fn>).mockResolvedValueOnce(undefined);

    const { startDeepen, getDeepenState } = await import("@/native/src/create/deepenSession");

    startDeepen(TEST_PARAMS);
    await vi.advanceTimersByTimeAsync(ALL_RETRIES_MS);

    expect(library.save).toHaveBeenCalledTimes(2);
    expect(getDeepenState().savedId).toBe("rec-fixed-id");
    expect(getDeepenState().failedNote).toBeNull();
    expect(fakeStore.items.size).toBe(0);
  });
});

// ── P1 clipboard: attemptId stored separately from supportCode ────────────────

describe("P1 clipboard — attemptId and supportCode stored independently in failed state", () => {
  it("stores supportCode and attemptId as separate fields when both are returned", async () => {
    const { ApiError } = await import("@/lib/api/client");

    apiDeepen.mockRejectedValueOnce(
      new (ApiError as new (msg: string, data: Record<string, unknown>) => InstanceType<typeof ApiError>)(
        "voice failed",
        { supportCode: "sc123456", attemptId: "attempt-full-id-12345" },
      ),
    );

    const { startDeepen, getDeepenState } = await import("@/native/src/create/deepenSession");

    startDeepen(TEST_PARAMS);
    await flushPromises();

    const st = getDeepenState();
    expect(st.supportCode).toBe("sc123456");
    expect(st.attemptId).toBe("attempt-full-id-12345");
  });

  it("stores null supportCode and the attemptId when server sends only attemptId", async () => {
    const { ApiError } = await import("@/lib/api/client");

    apiDeepen.mockRejectedValueOnce(
      new (ApiError as new (msg: string, data: Record<string, unknown>) => InstanceType<typeof ApiError>)(
        "timeout",
        { attemptId: "attempt-only-id" },
      ),
    );

    const { startDeepen, getDeepenState } = await import("@/native/src/create/deepenSession");

    startDeepen(TEST_PARAMS);
    await flushPromises();

    const st = getDeepenState();
    expect(st.supportCode).toBeNull();
    expect(st.attemptId).toBe("attempt-only-id");
  });
});

// ── P1 stale run: paid result saved silently when superseded ──────────────────

describe("P1 stale run — paid result saved silently when a newer startDeepen supersedes the old one", () => {
  it("calls library.save for the stale result even though run was superseded", async () => {
    const { library } = await import("@/native/src/seams/library");
    let resolveOldDeepen!: (value: unknown) => void;

    apiDeepen.mockImplementationOnce(() => new Promise((resolve) => { resolveOldDeepen = resolve; }));
    apiDeepen.mockRejectedValueOnce(new Error("second fail"));

    const { startDeepen } = await import("@/native/src/create/deepenSession");

    startDeepen(TEST_PARAMS);  // run = 1
    await flushPromises();

    startDeepen(TEST_PARAMS);  // run = 2 — supersedes the first
    await flushPromises();

    // Resolve the first (stale) request after the second has started
    resolveOldDeepen({
      id: "stale-rec",
      title: "Stale",
      lines: [],
      voiceId: "v1",
      audio: new ArrayBuffer(0),
      mime: "audio/mp4",
      focus: "peace",
      durationMinutes: 5,
    });
    await flushPromises();

    // library.save must have been called at least once for the stale result
    expect(library.save).toHaveBeenCalled();
  });
});

// ── P1 active-save superseded — paid result kept when the save fails mid-flight ──
//
// The user starts another Deepen while the first result is still being saved. If that save then
// fails, the first result must stay on the device and be counted for the Library banner, even
// though nothing on screen belongs to it any more.

describe("P1 active-save superseded — paid result kept when save fails mid-flight", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("keeps the first result in the pending store and counts it as failed", async () => {
    const { library } = await import("@/native/src/seams/library");

    // First API call returns successfully; the superseding run fails fast
    apiDeepen.mockResolvedValueOnce(SUCCESS_RESPONSE);
    apiDeepen.mockRejectedValueOnce(new Error("second fail"));
    (library.save as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("storage error"));

    const { startDeepen, getDeepenState } = await import("@/native/src/create/deepenSession");
    const { getPendingSavesState } = await import("@/native/src/create/saveRecovery");

    startDeepen(TEST_PARAMS);
    await vi.advanceTimersByTimeAsync(0); // API resolves; the first save attempt fails, retries pending

    startDeepen(TEST_PARAMS); // supersede while the first result is still retrying
    await vi.advanceTimersByTimeAsync(ALL_RETRIES_MS);

    // The screen shows the second run's failure, not the first result's save failure…
    expect(getDeepenState().failedNote).toBe("second fail");
    // …and the first paid result is kept on the device and offered for retry.
    expect(fakeStore.items.has("new-rec-1")).toBe(true);
    expect(getPendingSavesState().failed).toBe(1);
  });
});

// ── P1 creditReturned strict boolean ─────────────────────────────────────────
//
// creditReturned must only be true when the server explicitly sends boolean true.
// A truthy non-boolean (e.g. 1, "yes") must NOT be treated as a confirmed refund.

describe("P1 creditReturned — strict boolean check prevents assumed refunds", () => {
  it("does not set creditReturned:true when server returns a non-boolean truthy value", async () => {
    const { ApiError } = await import("@/lib/api/client");

    apiDeepen.mockRejectedValueOnce(
      new (ApiError as new (msg: string, data: Record<string, unknown>) => InstanceType<typeof ApiError>)(
        "failed",
        { creditReturned: 1 }, // number 1, not boolean true
      ),
    );

    const { startDeepen, getDeepenState } = await import("@/native/src/create/deepenSession");

    startDeepen(TEST_PARAMS);
    await flushPromises();

    expect(getDeepenState().creditReturned).toBe(false);
  });
});

// ── bounded retry after Leave — the paid result reaches the Library or waits for a retry ──

describe("bounded retry after Leave — the paid result reaches the Library or waits for a retry", () => {
  // These tests use fake timers to control the retry backoff delays.
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("retries the save when it fails once and succeeds on the second attempt", async () => {
    const { library } = await import("@/native/src/seams/library");

    (library.save as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(new Error("transient disk error"))
      .mockResolvedValueOnce(undefined);

    let resolveApi!: (val: unknown) => void;
    apiDeepen.mockImplementation(() => new Promise(r => { resolveApi = r; }));

    const { startDeepen, cancelDeepen } = await import("@/native/src/create/deepenSession");
    const { getPendingSavesState } = await import("@/native/src/create/saveRecovery");

    startDeepen(TEST_PARAMS);
    await vi.advanceTimersByTimeAsync(0); // flush module imports

    cancelDeepen(); // the user leaves — request keeps running

    resolveApi(SUCCESS_RESPONSE);
    await vi.advanceTimersByTimeAsync(0);     // attempt 0: save rejects
    await vi.advanceTimersByTimeAsync(1_001); // attempt 1 after the 1 s delay: succeeds

    expect(library.save).toHaveBeenCalledTimes(2);
    expect(getPendingSavesState().failed).toBe(0);
    expect(fakeStore.items.size).toBe(0);
  });

  it("after all three attempts fail the result waits on the device and the Library banner counts it", async () => {
    const { library } = await import("@/native/src/seams/library");

    (library.save as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("storage full"));

    let resolveApi!: (val: unknown) => void;
    apiDeepen.mockImplementation(() => new Promise(r => { resolveApi = r; }));

    const { startDeepen, cancelDeepen } = await import("@/native/src/create/deepenSession");
    const { getPendingSavesState } = await import("@/native/src/create/saveRecovery");

    startDeepen(TEST_PARAMS);
    await vi.advanceTimersByTimeAsync(0);

    cancelDeepen();

    resolveApi(SUCCESS_RESPONSE);
    await vi.advanceTimersByTimeAsync(ALL_RETRIES_MS);

    expect(library.save).toHaveBeenCalledTimes(3);
    expect(getPendingSavesState().failed).toBe(1);
    expect(fakeStore.items.has("new-rec-1")).toBe(true);
  });

  it("Tap to retry (replayPendingSaves) saves it and clears the count once storage recovers", async () => {
    const { library } = await import("@/native/src/seams/library");

    (library.save as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("storage full"));

    let resolveApi!: (val: unknown) => void;
    apiDeepen.mockImplementation(() => new Promise(r => { resolveApi = r; }));

    const { startDeepen, cancelDeepen } = await import("@/native/src/create/deepenSession");
    const { getPendingSavesState, replayPendingSaves } = await import("@/native/src/create/saveRecovery");

    startDeepen(TEST_PARAMS);
    await vi.advanceTimersByTimeAsync(0);
    cancelDeepen();
    resolveApi(SUCCESS_RESPONSE);
    await vi.advanceTimersByTimeAsync(ALL_RETRIES_MS);

    expect(getPendingSavesState().failed).toBe(1);

    // Storage recovers — the banner's retry succeeds
    (library.save as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);

    const stillFailed = replayPendingSaves();
    await vi.advanceTimersByTimeAsync(0);

    expect(await stillFailed).toBe(0);
    expect(getPendingSavesState().failed).toBe(0);
    expect(fakeStore.items.size).toBe(0);
  });

  it("shows the fallback disclosure when replayPendingSaves saves a fallback item", async () => {
    const { Alert } = await import("react-native");
    const alertSpy = vi.spyOn(Alert, "alert").mockImplementation(() => {});

    const { library } = await import("@/native/src/seams/library");
    (library.save as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("storage full"));

    const FALLBACK_RESPONSE = {
      id: "fallback-rec-1",
      title: "Peace",
      lines: ["You breathe in slowly"],
      voiceId: "v1",
      focus: "peace",
      durationMinutes: 5 as const,
      audio: new ArrayBuffer(0),
      mime: "audio/mpeg" as const,
      fallbackUsed: true,
    };

    let resolveApi!: (val: unknown) => void;
    apiDeepen.mockImplementation(() => new Promise(r => { resolveApi = r; }));

    const { startDeepen, cancelDeepen } = await import("@/native/src/create/deepenSession");
    const { getPendingSavesState, replayPendingSaves } = await import("@/native/src/create/saveRecovery");

    startDeepen(TEST_PARAMS);
    await vi.advanceTimersByTimeAsync(0);
    cancelDeepen();
    resolveApi(FALLBACK_RESPONSE);
    await vi.advanceTimersByTimeAsync(ALL_RETRIES_MS);

    expect(getPendingSavesState().failed).toBe(1);

    (library.save as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    const stillFailed = replayPendingSaves();
    await vi.advanceTimersByTimeAsync(0);

    expect(await stillFailed).toBe(0);
    // replayPendingSaves defers the alert via setTimeout(500) so the host view
    // is mounted before the dialog fires; advance past that delay here.
    await vi.advanceTimersByTimeAsync(500);
    expect(alertSpy).toHaveBeenCalledWith(
      "Script adjusted",
      "We used your current script because the writer was unavailable.",
    );

    alertSpy.mockRestore();
  });
});

// ── P1 durable (PR #674) — a paid result survives an app restart ──────────────
//
// Fails without the fix: the earlier build kept a failed background save only in module
// memory, so after a restart nothing was left to replay and the paid audio was gone.

describe("P1 durable — a paid result whose save failed survives an app restart", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("is written to the pending store before the first save attempt, and replayed on the next launch", async () => {
    const { library } = await import("@/native/src/seams/library");
    const order: string[] = [];
    fakeStore.put.mockImplementation(async (it) => {
      order.push("put");
      fakeStore.items.set(it.variation.id, it);
    });
    (library.save as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      order.push("save");
      throw new Error("disk full");
    });

    let resolveApi!: (val: unknown) => void;
    apiDeepen.mockImplementation(() => new Promise(r => { resolveApi = r; }));

    const { startDeepen, cancelDeepen } = await import("@/native/src/create/deepenSession");

    startDeepen(TEST_PARAMS);
    await vi.advanceTimersByTimeAsync(0);
    cancelDeepen(); // the user left the wait screen
    resolveApi(SUCCESS_RESPONSE);
    await vi.advanceTimersByTimeAsync(ALL_RETRIES_MS);

    // Kept on the device before any save was tried; every bounded attempt failed.
    expect(order[0]).toBe("put");
    expect(order.filter((x) => x === "save")).toHaveLength(3);
    expect(fakeStore.items.has("new-rec-1")).toBe(true);

    // ── App restart: module memory is gone, the device's pending store is not ──
    vi.resetModules();
    const { library: libraryAfterRestart } = await import("@/native/src/seams/library");
    (libraryAfterRestart.save as ReturnType<typeof vi.fn>).mockReset();
    (libraryAfterRestart.save as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);

    // What the root layout does at launch.
    const { replayPendingSaves, getPendingSavesState } = await import("@/native/src/create/saveRecovery");
    const stillFailed = replayPendingSaves();
    await vi.advanceTimersByTimeAsync(0);

    expect(await stillFailed).toBe(0);
    expect(libraryAfterRestart.save).toHaveBeenCalledTimes(1);
    expect(libraryAfterRestart.save).toHaveBeenCalledWith(
      expect.objectContaining({ id: "new-rec-1", title: "Peace", parentId: "m1" }),
      expect.objectContaining({ mime: "audio/mpeg" }),
    );
    expect(fakeStore.items.size).toBe(0);
    expect(getPendingSavesState().failed).toBe(0);
  });

  it("a result the device refused to store is still saved by a retry in this session", async () => {
    const { library } = await import("@/native/src/seams/library");
    fakeStore.put.mockRejectedValue(new Error("storage blocked"));
    (library.save as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("disk full"));
    apiDeepen.mockResolvedValue(SUCCESS_RESPONSE);

    const { startDeepen, cancelDeepen } = await import("@/native/src/create/deepenSession");
    const { getPendingSavesState, replayPendingSaves } = await import("@/native/src/create/saveRecovery");

    startDeepen(TEST_PARAMS);
    await vi.advanceTimersByTimeAsync(0);
    cancelDeepen();
    await vi.advanceTimersByTimeAsync(ALL_RETRIES_MS);

    expect(fakeStore.items.size).toBe(0);
    expect(getPendingSavesState().failed).toBe(1);

    (library.save as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    const stillFailed = replayPendingSaves();
    await vi.advanceTimersByTimeAsync(0);
    expect(await stillFailed).toBe(0);
    expect(getPendingSavesState().failed).toBe(0);
  });
});

// ── P1 (Sinatra at 1346200) — a save that kept only the script is not a save ──
//
// On the web, library.save() resolves after storing the script alone when the recording's
// IndexedDB write fails (DeviceStore.saveManifestation swallows it, hasAudio: false). Fails
// without the fix: trySave trusted the resolved promise and deleted the only copy of the audio.

describe("P1 web script-only save — the recovery copy is kept until the library holds the audio", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("keeps the pending copy, shows the failure, and counts it for the Library banner", async () => {
    const { library } = await import("@/native/src/seams/library");
    // The web library: save resolves, but what it holds has no recording.
    (library.save as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    (library.get as ReturnType<typeof vi.fn>).mockImplementation(async (id: string) => ({ id, hasAudio: false }));
    apiDeepen.mockResolvedValue(SUCCESS_RESPONSE);

    const { startDeepen, getDeepenState } = await import("@/native/src/create/deepenSession");
    const { getPendingSavesState } = await import("@/native/src/create/saveRecovery");

    startDeepen(TEST_PARAMS);
    await vi.advanceTimersByTimeAsync(ALL_RETRIES_MS);

    expect(library.save).toHaveBeenCalledTimes(3);
    expect(fakeStore.items.has("new-rec-1")).toBe(true);
    expect(fakeStore.remove).not.toHaveBeenCalled();
    expect(getDeepenState().savedId).toBeNull();
    expect(getDeepenState().failedNote).toBe("The recording could not be stored on this device.");
    expect(getPendingSavesState().failed).toBe(1);
  });

  it("forgets the copy once the library confirms it holds the recording", async () => {
    const { library } = await import("@/native/src/seams/library");
    (library.get as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(null)                                   // not in the library yet
      .mockResolvedValueOnce({ id: "new-rec-1", hasAudio: false }) // room for the script only…
      .mockResolvedValueOnce({ id: "new-rec-1", hasAudio: true });  // …then the recording lands
    apiDeepen.mockResolvedValue(SUCCESS_RESPONSE);

    const { startDeepen, getDeepenState } = await import("@/native/src/create/deepenSession");

    startDeepen(TEST_PARAMS);
    await vi.advanceTimersByTimeAsync(ALL_RETRIES_MS);

    expect(library.save).toHaveBeenCalledTimes(2);
    expect(getDeepenState().savedId).toBe("new-rec-1");
    expect(fakeStore.items.size).toBe(0);
  });
});

// ── P3 (Sinatra at 97c22ba) — a pending lookup that fails is not a saved recording ──

describe("P3 retry after a failed save — an unreadable pending store is not a success", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("Retry reports a failure instead of navigating to a recording that was never saved", async () => {
    const { library } = await import("@/native/src/seams/library");
    (library.save as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("disk full"));
    (library.get as ReturnType<typeof vi.fn>).mockResolvedValue(null); // the library never got it
    apiDeepen.mockResolvedValue(SUCCESS_RESPONSE);

    const { startDeepen, retryDeepen, getDeepenState } = await import("@/native/src/create/deepenSession");

    startDeepen(TEST_PARAMS);
    await vi.advanceTimersByTimeAsync(ALL_RETRIES_MS);
    expect(getDeepenState().failedNote).toBe("disk full");

    // The store cannot be read now, so the kept copy is out of reach for this retry.
    fakeStore.list.mockRejectedValue(new Error("storage unavailable"));
    retryDeepen();
    await vi.advanceTimersByTimeAsync(0);

    expect(getDeepenState().savedId).toBeNull();
    expect(getDeepenState().failedNote).toBe("The recording could not be found on this device. Try again.");
    expect(fakeStore.items.has("new-rec-1")).toBe(true); // still kept for the next launch
  });
});

// ── P1 (Sinatra at 74e72b6) — a replay never writes over a recording the library holds ──
//
// The kept copy outlives a save whose cleanup failed. Fails without the fix: the next launch
// replayed it with an unconditional library.save(), putting the original script, voice and audio
// back over whatever the user had edited or re-recorded since.

describe("P1 delivered item — the kept copy is removed, the library item is not written again", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("after a save whose cleanup failed, the next launch removes the copy and keeps the user's edits", async () => {
    const { library } = await import("@/native/src/seams/library");
    fakeStore.remove.mockRejectedValue(new Error("storage busy")); // cleanup fails, the copy stays
    apiDeepen.mockResolvedValue(SUCCESS_RESPONSE);

    const { startDeepen, getDeepenState } = await import("@/native/src/create/deepenSession");
    startDeepen(TEST_PARAMS);
    await vi.advanceTimersByTimeAsync(0);

    expect(library.save).toHaveBeenCalledTimes(1);
    expect(getDeepenState().savedId).toBe("new-rec-1"); // the recording is in the library
    expect(fakeStore.items.has("new-rec-1")).toBe(true); // …and the copy is still on the device

    // ── App restart. Meanwhile the user re-recorded the item: the library holds a newer version ──
    vi.resetModules();
    const { library: lib2 } = await import("@/native/src/seams/library");
    (lib2.save as ReturnType<typeof vi.fn>).mockClear(); // only what the replay writes counts from here
    (lib2.get as ReturnType<typeof vi.fn>).mockResolvedValue({ id: "new-rec-1", title: "Edited", hasAudio: true });
    fakeStore.remove.mockImplementation(async (id: string) => { fakeStore.items.delete(id); });

    const { replayPendingSaves, getPendingSavesState } = await import("@/native/src/create/saveRecovery");
    const stillFailed = replayPendingSaves();
    await vi.advanceTimersByTimeAsync(0);

    expect(await stillFailed).toBe(0);
    expect(lib2.save).not.toHaveBeenCalled(); // the newer recording is left alone
    expect(fakeStore.items.size).toBe(0);     // only the stale copy goes
    expect(getPendingSavesState().failed).toBe(0);
  });

  it("the save-only Retry opens the recording without writing it again when the library already holds it", async () => {
    const { library } = await import("@/native/src/seams/library");
    (library.save as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("disk full"));
    apiDeepen.mockResolvedValue(SUCCESS_RESPONSE);

    const { startDeepen, retryDeepen, getDeepenState } = await import("@/native/src/create/deepenSession");
    startDeepen(TEST_PARAMS);
    await vi.advanceTimersByTimeAsync(ALL_RETRIES_MS);
    expect(getDeepenState().failedNote).toBe("disk full");

    // The recording reached the library by another path (the launch replay in another tab, say).
    (library.get as ReturnType<typeof vi.fn>).mockResolvedValue({ id: "new-rec-1", hasAudio: true });
    (library.save as ReturnType<typeof vi.fn>).mockReset();

    retryDeepen();
    await vi.advanceTimersByTimeAsync(0);

    expect(library.save).not.toHaveBeenCalled();
    expect(getDeepenState().savedId).toBe("new-rec-1");
    expect(fakeStore.items.size).toBe(0);
  });

  it("fails closed when the library cannot be read: nothing is written, the copy stays", async () => {
    const { library } = await import("@/native/src/seams/library");
    (library.get as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("library unreadable"));
    apiDeepen.mockResolvedValue(SUCCESS_RESPONSE);

    const { startDeepen, getDeepenState } = await import("@/native/src/create/deepenSession");
    const { getPendingSavesState } = await import("@/native/src/create/saveRecovery");
    startDeepen(TEST_PARAMS);
    await vi.advanceTimersByTimeAsync(ALL_RETRIES_MS);

    expect(library.save).not.toHaveBeenCalled();
    expect(getDeepenState().savedId).toBeNull();
    expect(getDeepenState().failedNote).toBe("The library could not be read. Try again.");
    expect(fakeStore.items.has("new-rec-1")).toBe(true);
    expect(getPendingSavesState().failed).toBe(1);
  });
});

// ── P1-707: delivery params saved to variation ────────────────────────────────

describe("P1-707 — speedStep and cadenceStep are saved to the variation", () => {
  it("saves speedStep and cadenceStep in the variation when provided", async () => {
    apiDeepen.mockResolvedValue(SUCCESS_RESPONSE);

    const { startDeepen } = await import("@/native/src/create/deepenSession");
    startDeepen({ ...TEST_PARAMS, speedStep: "faster" as const, cadenceStep: "long" as const });
    await flushPromises();

    const savedVariation = vi.mocked(library.save).mock.calls[0]?.[0] as Record<string, unknown>;
    expect(savedVariation?.speedStep).toBe("faster");
    expect(savedVariation?.cadenceStep).toBe("long");
  });

  it("omits speedStep and cadenceStep from the variation when not provided", async () => {
    apiDeepen.mockResolvedValue(SUCCESS_RESPONSE);

    const { startDeepen } = await import("@/native/src/create/deepenSession");
    startDeepen(TEST_PARAMS);
    await flushPromises();

    const savedVariation = vi.mocked(library.save).mock.calls[0]?.[0] as Record<string, unknown>;
    expect(savedVariation?.speedStep).toBeUndefined();
    expect(savedVariation?.cadenceStep).toBeUndefined();
  });
});
