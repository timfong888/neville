// Regression for PR #696 P1: when the 90-second watchdog fires (AbortError),
// the failure `made` must carry a support reference code AND fire a client
// telemetry event so the failure is traceable. Without the fix, made.supportCode
// is undefined and api.clientEvent is never called.
import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import { DEFAULT_VOICE_ID } from "@/lib/voices";
import { ApiError } from "@/lib/api/client";

const mockManifest = vi.fn();
const mockClientEvent = vi.fn().mockResolvedValue(undefined);

vi.mock("@/native/src/accountStore", () => ({
  currentView: () => ({
    account: { enabled: true as const, user: { id: "u1", name: "Tim", email: "t@test.com", image: null } },
    checked: true,
  }),
}));
vi.mock("@/native/src/api", () => ({ api: { manifest: mockManifest, clientEvent: mockClientEvent } }));
vi.mock("@/native/src/config", () => ({ PAYWALL_ENABLED: true, SHOW_VOICE_MODEL: false }));
vi.mock("@/native/src/seams/kv", () => ({
  kv: { get: vi.fn().mockResolvedValue(null), set: vi.fn().mockResolvedValue(true), remove: vi.fn() },
}));
vi.mock("@/native/src/seams/library", () => ({
  library: { save: vi.fn(), subscribe: vi.fn(() => () => {}) },
}));
vi.mock("@/native/src/seams/settings", () => ({
  settings: {
    read: vi.fn().mockResolvedValue({
      voiceId: DEFAULT_VOICE_ID, pace: "slow", tone: "calm", speedStep: "slower", cadenceStep: "natural",
    }),
    write: vi.fn().mockResolvedValue(true),
    subscribe: vi.fn().mockReturnValue(() => {}),
  },
}));

type Made = { note: string; supportCode?: string; recording: unknown } | null;
type SessionState = { making: boolean; made: Made; paywallError: { type: string } | null };

let createFn: () => boolean;
let getCreateState: () => SessionState;
let editFn: (p: { want?: string }) => void;
let leaveFn: () => void;
let clearPaywallErrorFn: () => void;

beforeAll(async () => {
  const session = await import("@/native/src/create/session");
  createFn = session.create;
  getCreateState = session.getCreateState as () => SessionState;
  editFn = session.edit;
  leaveFn = session.leave;
  clearPaywallErrorFn = session.clearPaywallError;
  editFn({ want: "I am calm and confident" });
});

afterEach(async () => {
  mockManifest.mockReset();
  mockClientEvent.mockClear();
  leaveFn();
  clearPaywallErrorFn();
  vi.useRealTimers();
  await new Promise<void>((r) => setTimeout(r, 20));
});

// Rejects with AbortError once the AbortSignal fires (mirrors real fetch behaviour).
function hangUntilAborted(_req: unknown, opts?: { signal?: AbortSignal }): Promise<never> {
  return new Promise<never>((_, reject) => {
    if (opts?.signal?.aborted) {
      reject(Object.assign(new Error("The user aborted a request."), { name: "AbortError" }));
      return;
    }
    opts?.signal?.addEventListener("abort", () => {
      reject(Object.assign(new Error("The user aborted a request."), { name: "AbortError" }));
    });
  });
}

const tick = () => Promise.resolve();

describe("PR-696 P1: watchdog AbortError — supportCode and telemetry", () => {
  it("sets made.supportCode when the 90s watchdog fires", async () => {
    vi.useFakeTimers();
    mockManifest.mockImplementationOnce(hangUntilAborted);

    createFn();
    await tick();
    await tick();
    await vi.advanceTimersByTimeAsync(90_001);

    const s = getCreateState();
    expect(s.made).not.toBeNull();
    expect(s.made!.supportCode).toBeDefined();
    expect(typeof s.made!.supportCode).toBe("string");
    expect(s.made!.supportCode!.length).toBeGreaterThan(0);
  });

  it("fires attempt_failed clientEvent with reason_code=timeout when the watchdog fires", async () => {
    vi.useFakeTimers();
    mockManifest.mockImplementationOnce(hangUntilAborted);

    createFn();
    await tick();
    await tick();
    await vi.advanceTimersByTimeAsync(90_001);

    expect(mockClientEvent).toHaveBeenCalledWith(
      "attempt_failed",
      expect.objectContaining({ reason_code: "timeout", route: "manifest", stage: "network" }),
    );
  });

  it("reports a watchdog abort after leaving exactly once without changing state", async () => {
    vi.useFakeTimers();
    mockManifest.mockImplementationOnce(hangUntilAborted);
    expect(createFn()).toBe(true);
    await tick();
    await tick();
    const attemptId = mockManifest.mock.calls[0][1].attemptId;
    leaveFn();
    const stateAfterLeaving = getCreateState();

    await vi.advanceTimersByTimeAsync(90_001);
    expect(mockClientEvent).toHaveBeenCalledOnce();
    expect(mockClientEvent).toHaveBeenCalledWith("attempt_failed", {
      attempt_id: attemptId, route: "manifest", stage: "network", reason_code: "timeout",
    });
    expect(getCreateState()).toEqual(stateAfterLeaving);
  });

  it("reports a network failure after leaving exactly once without changing state", async () => {
    const first = Promise.withResolvers<never>();
    mockManifest.mockReturnValueOnce(first.promise);
    expect(createFn()).toBe(true);
    await vi.waitFor(() => expect(mockManifest).toHaveBeenCalledTimes(1));
    const attemptId = mockManifest.mock.calls[0][1].attemptId;
    leaveFn();
    const stateAfterLeaving = getCreateState();

    first.reject(new TypeError("offline"));
    await vi.waitFor(() => expect(mockClientEvent).toHaveBeenCalledOnce());
    expect(mockClientEvent).toHaveBeenCalledWith("attempt_failed", {
      attempt_id: attemptId, route: "manifest", stage: "network", reason_code: "network_error",
    });
    expect(getCreateState()).toEqual(stateAfterLeaving);
  });

  it("reports server failures with codes only, including paywall timeouts", async () => {
    for (const [status, code, reason] of [[503, "unavailable", "server_error"], [504, "timeout", "timeout"]] as const) {
      mockManifest.mockRejectedValueOnce(new ApiError("private script text", status, code));
      createFn();
      await vi.waitFor(() => expect(mockClientEvent).toHaveBeenCalledWith("attempt_failed", {
        attempt_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        route: "manifest", stage: "network", reason_code: reason,
      }));
      expect(mockClientEvent).toHaveBeenCalledTimes(1);
      mockClientEvent.mockClear();
      leaveFn();
      clearPaywallErrorFn();
    }
  });

  it.each([false, true])("reports a stale 503 after leaving (new attempt: %s)", async (startNewAttempt) => {
    const first = Promise.withResolvers<never>();
    mockManifest.mockReturnValueOnce(first.promise);
    expect(createFn()).toBe(true);
    await vi.waitFor(() => expect(mockManifest).toHaveBeenCalledTimes(1));
    const attemptId = mockManifest.mock.calls[0][1].attemptId;

    leaveFn();
    if (startNewAttempt) {
      mockManifest.mockResolvedValueOnce({
        lines: ["You are calm."], audio: new ArrayBuffer(4), mime: "audio/mpeg",
        voiceId: DEFAULT_VOICE_ID, source: "personal", starts: [0],
      });
      expect(createFn()).toBe(true);
      await vi.waitFor(() => expect(getCreateState().made).not.toBeNull());
    }
    const stateBeforeFailure = getCreateState();
    first.reject(new ApiError("private script text", 503, "unavailable"));
    await vi.waitFor(() => expect(mockClientEvent).toHaveBeenCalledTimes(1));
    expect(mockClientEvent).toHaveBeenCalledWith("attempt_failed", {
      attempt_id: attemptId, route: "manifest", stage: "network", reason_code: "server_error",
    });
    expect(getCreateState()).toEqual(stateBeforeFailure);
  });

  it("does not fire attempt_failed clientEvent on a successful request", async () => {
    mockManifest.mockResolvedValueOnce({
      lines: ["You are calm."],
      audio: new ArrayBuffer(4),
      mime: "audio/mpeg",
      voiceId: DEFAULT_VOICE_ID,
      source: "personal",
      starts: [0],
    });

    createFn();
    await tick();
    await tick();
    await new Promise<void>((r) => setTimeout(r, 50));

    expect(mockClientEvent).not.toHaveBeenCalledWith("attempt_failed", expect.anything());
  });
});
