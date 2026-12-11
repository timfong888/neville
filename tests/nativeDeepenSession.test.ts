/**
 * Tests for deepenSession.ts (issue #672).
 *
 * P1a: retryDeepen reuses the original attemptId so a double-charge cannot occur
 *      when a retry follows an uncertain (timeout/5xx) failure.
 * save-on-leave: library.save() is called even if the user navigates away before
 *      the request completes — the recording appears in Library without the user
 *      staying on the wait screen.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { library } from "@/native/src/seams/library";

// ── deep mocks ────────────────────────────────────────────────────────────────

const apiDeepen = vi.fn();
vi.mock("@/native/src/api", () => ({
  api: { deepen: (...args: unknown[]) => apiDeepen(...args) },
}));

vi.mock("@/native/src/seams/library", () => ({
  library: { save: vi.fn().mockResolvedValue(undefined) },
}));

vi.mock("@/lib/voices", () => ({
  resolveVoice: () => ({ id: "v1", name: "Voice 1" }),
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
  vi.resetModules();
});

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

describe("P1c — retryDeepen retries the save without a new API call after library.save fails", () => {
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
    (library.save as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("Storage full"));

    const { startDeepen, retryDeepen, getDeepenState } = await import("@/native/src/create/deepenSession");

    startDeepen(TEST_PARAMS);
    await flushPromises();

    expect(getDeepenState().failedNote).toBeTruthy();
    expect(apiDeepen).toHaveBeenCalledTimes(1);

    // Retry — save now succeeds
    (library.save as ReturnType<typeof vi.fn>).mockResolvedValueOnce(undefined);

    retryDeepen();
    await flushPromises();

    // No additional API call — save-only retry
    expect(apiDeepen).toHaveBeenCalledTimes(1);
    expect(getDeepenState().savedId).toBeTruthy();
    expect(getDeepenState().failedNote).toBeNull();
  });

  it("retains the same savedId after a save-only retry", async () => {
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

    const { startDeepen, retryDeepen, getDeepenState } = await import("@/native/src/create/deepenSession");

    startDeepen(TEST_PARAMS);
    await flushPromises();

    retryDeepen();
    await flushPromises();

    expect(getDeepenState().savedId).toBe("rec-fixed-id");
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

// ── P1 active-save superseded — data loss fix ────────────────────────────────
//
// When library.save fails in the active path AFTER startDeepen has cleared
// pendingResult (concurrent supersede), the catch block must still queue the
// paid result via the local activeSave reference — not silently drop it.

describe("P1 active-save superseded — paid result queued when save fails mid-flight", () => {
  it("pushes to staleSaveQueue when library.save fails after the run is superseded", async () => {
    const { library } = await import("@/native/src/seams/library");

    // First API call returns successfully
    apiDeepen.mockResolvedValueOnce(SUCCESS_RESPONSE);
    // Second API call (the superseding run) fails fast
    apiDeepen.mockRejectedValueOnce(new Error("second fail"));

    // Make library.save stall so we can supersede the run before it resolves
    let rejectSave!: (err: Error) => void;
    (library.save as ReturnType<typeof vi.fn>).mockImplementationOnce(
      () => new Promise<void>((_, reject) => { rejectSave = reject; }),
    );

    const { startDeepen, getDeepenState, getStaleSaveQueueLength } =
      await import("@/native/src/create/deepenSession");

    // Run 1: API in flight
    startDeepen(TEST_PARAMS);
    await flushPromises(); // API resolves; library.save is now pending

    // Supersede: run 2 clears pendingResult
    startDeepen(TEST_PARAMS);
    await flushPromises(); // second API fails

    // Now the original save fails — run 1 is stale
    rejectSave(new Error("storage error"));
    await flushPromises();

    // Paid result must be salvaged to the stale queue, not silently dropped
    expect(getStaleSaveQueueLength()).toBe(1);
    expect(getDeepenState().staleSavePending).toBe(true);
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

// ── stale-save retry — bounded retries protect paid audio ────────────────────
//
// When the stale (superseded/cancelled) path's library.save fails, the error must
// never be silently swallowed.  Up to 3 attempts are made; on final failure the
// item is queued and staleSavePending is set so the user can trigger a retry.

describe("stale-save retry — bounded retries protect paid audio", () => {
  // These tests use fake timers to control the retry backoff delays.
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("retries the stale save when it fails once and succeeds on the second attempt", async () => {
    const { library } = await import("@/native/src/seams/library");

    (library.save as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(new Error("transient disk error"))
      .mockResolvedValueOnce(undefined);

    let resolveApi!: (val: unknown) => void;
    apiDeepen.mockImplementation(() => new Promise(r => { resolveApi = r; }));

    const { startDeepen, cancelDeepen, getDeepenState } = await import("@/native/src/create/deepenSession");

    startDeepen(TEST_PARAMS);
    await vi.advanceTimersByTimeAsync(0); // flush module imports

    cancelDeepen(); // mark stale — request keeps running

    resolveApi(SUCCESS_RESPONSE);
    // Attempt 0: immediate save call → rejects
    await vi.advanceTimersByTimeAsync(0);

    // Advance past the 1 s delay before attempt 1
    await vi.advanceTimersByTimeAsync(1_001);

    // Attempt 1 succeeds; staleSavePending stays false
    expect(library.save).toHaveBeenCalledTimes(2);
    expect(getDeepenState().staleSavePending).toBe(false);
  });

  it("sets staleSavePending when all 3 save attempts fail — user sees the retry option", async () => {
    const { library } = await import("@/native/src/seams/library");

    (library.save as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("storage full"));

    let resolveApi!: (val: unknown) => void;
    apiDeepen.mockImplementation(() => new Promise(r => { resolveApi = r; }));

    const { startDeepen, cancelDeepen, getDeepenState, getStaleSaveQueueLength } =
      await import("@/native/src/create/deepenSession");

    startDeepen(TEST_PARAMS);
    await vi.advanceTimersByTimeAsync(0);

    cancelDeepen();

    resolveApi(SUCCESS_RESPONSE);
    await vi.advanceTimersByTimeAsync(0);    // attempt 0 fails
    await vi.advanceTimersByTimeAsync(1_001); // attempt 1 (1 s delay)
    await vi.advanceTimersByTimeAsync(2_001); // attempt 2 (2 s delay)

    expect(library.save).toHaveBeenCalledTimes(3);
    expect(getDeepenState().staleSavePending).toBe(true);
    expect(getStaleSaveQueueLength()).toBe(1);
  });

  it("retryStaleSaves flushes the queue and clears staleSavePending when save succeeds", async () => {
    const { library } = await import("@/native/src/seams/library");

    // All retries fail during the stale path
    (library.save as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("storage full"));

    let resolveApi!: (val: unknown) => void;
    apiDeepen.mockImplementation(() => new Promise(r => { resolveApi = r; }));

    const { startDeepen, cancelDeepen, retryStaleSaves, getDeepenState, getStaleSaveQueueLength } =
      await import("@/native/src/create/deepenSession");

    startDeepen(TEST_PARAMS);
    await vi.advanceTimersByTimeAsync(0);
    cancelDeepen();
    resolveApi(SUCCESS_RESPONSE);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1_001);
    await vi.advanceTimersByTimeAsync(2_001);

    expect(getDeepenState().staleSavePending).toBe(true);

    // Storage recovers — now retryStaleSaves should succeed
    (library.save as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);

    retryStaleSaves();
    await vi.advanceTimersByTimeAsync(0); // flush async save

    expect(getDeepenState().staleSavePending).toBe(false);
    expect(getStaleSaveQueueLength()).toBe(0);
  });
});
