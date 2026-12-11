/**
 * Tests for deepenSession.ts (issue #672 fix round 2).
 *
 * P1a: retryDeepen reuses the original attemptId so a double-charge cannot occur
 *      when a retry follows an uncertain (timeout/5xx) failure.
 * P1b: cancelDeepen aborts the in-flight fetch signal so no billable network call
 *      continues after the user leaves the screen.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

function flushPromises(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}

// ── setup / teardown ──────────────────────────────────────────────────────────

beforeEach(() => {
  attemptIdCounter = 0;
  apiDeepen.mockReset();
  // Reset module state between tests by re-importing with a fresh module registry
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

// ── P1b: AbortController on cancel ───────────────────────────────────────────

describe("P1b — cancelDeepen aborts the in-flight fetch signal", () => {
  it("signal.aborted is true after cancelDeepen is called while making", async () => {
    let capturedSignal: AbortSignal | undefined;
    apiDeepen.mockImplementation((_req: unknown, opts: { signal?: AbortSignal } = {}) => {
      capturedSignal = opts.signal;
      return new Promise(() => {}); // never resolves — simulates in-flight request
    });

    const { startDeepen, cancelDeepen } = await import("@/native/src/create/deepenSession");

    startDeepen(TEST_PARAMS);
    await flushPromises();

    expect(capturedSignal).toBeDefined();
    expect(capturedSignal!.aborted).toBe(false);

    cancelDeepen();

    expect(capturedSignal!.aborted).toBe(true);
  });

  it("state resets to idle after cancelDeepen", async () => {
    apiDeepen.mockImplementation(() => new Promise(() => {}));

    const { startDeepen, cancelDeepen, getDeepenState } = await import("@/native/src/create/deepenSession");

    startDeepen(TEST_PARAMS);
    await flushPromises();

    expect(getDeepenState().making).toBe(true);

    cancelDeepen();

    expect(getDeepenState().making).toBe(false);
    expect(getDeepenState().failedNote).toBeNull();
  });
});
