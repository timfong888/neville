// Regression for PR #696 (PAYWALL_ENABLED=false): when settings.read() rejects,
// the outer try/catch must set supportCode on `made` and emit attempt_failed.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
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
vi.mock("@/native/src/config", () => ({ PAYWALL_ENABLED: false, SHOW_VOICE_MODEL: false }));
vi.mock("@/native/src/seams/kv", () => ({
  kv: { get: vi.fn().mockResolvedValue(null), set: vi.fn().mockResolvedValue(true), remove: vi.fn() },
}));
vi.mock("@/native/src/seams/library", () => ({
  library: { save: vi.fn(), subscribe: vi.fn(() => () => {}) },
}));

const mockSettingsRead = vi.fn().mockResolvedValue({
  voiceId: "voice-1", pace: "slow", tone: "calm", speedStep: "slower", cadenceStep: "natural",
});
vi.mock("@/native/src/seams/settings", () => ({
  settings: {
    read: (...args: unknown[]) => mockSettingsRead(...args),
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
  mockSettingsRead.mockResolvedValue({
    voiceId: "voice-1", pace: "slow", tone: "calm", speedStep: "slower", cadenceStep: "natural",
  });
  leaveFn();
  clearPaywallErrorFn();
  await new Promise<void>((r) => setTimeout(r, 20));
});

const wait = () => new Promise<void>((r) => setTimeout(r, 50));

describe("Create failure telemetry without paywall", () => {
  it.each([503, 504])("reports a %i response exactly once", async (status) => {
    mockManifest.mockRejectedValueOnce(new ApiError("private script text", status, "unavailable"));
    expect(createFn()).toBe(true);
    await vi.waitFor(() => expect(getCreateState().making).toBe(false));

    const attemptId = mockManifest.mock.calls[0][1].attemptId;
    expect(mockClientEvent).toHaveBeenCalledOnce();
    expect(mockClientEvent).toHaveBeenCalledWith("attempt_failed", {
      attempt_id: attemptId, route: "manifest", stage: "network",
      reason_code: status === 504 ? "timeout" : "server_error",
    });
    expect(getCreateState().made?.recording).toBeNull();
  });

  it("reports a network failure after leaving without changing the current state", async () => {
    const first = Promise.withResolvers<never>();
    mockManifest.mockReturnValueOnce(first.promise).mockRejectedValueOnce(new TypeError("offline"));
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
});

describe("696 — session.ts outer catch, PAYWALL_ENABLED=false (non-paywall path)", () => {
  it("sets supportCode on made when settings.read() rejects", async () => {
    mockSettingsRead.mockRejectedValueOnce(new Error("settings read failed"));

    createFn();
    await wait();

    const s = getCreateState();
    expect(s.making).toBe(false);
    expect(s.made).not.toBeNull();
    expect(s.made!.supportCode).toBeDefined();
    expect(s.made!.supportCode!.length).toBeGreaterThan(0);
  });

  it("shows a specific settings-read message, not the generic fallback", async () => {
    mockSettingsRead.mockRejectedValueOnce(new Error("settings read failed"));

    createFn();
    await wait();

    const s = getCreateState();
    expect(s.made!.note).toMatch(/settings/i);
    expect(s.made!.note).toMatch(/restart/i);
    expect(s.made!.note).not.toContain("could not be made just now");
  });

  it("emits attempt_failed clientEvent with stage=settings when settings.read() rejects", async () => {
    mockSettingsRead.mockRejectedValueOnce(new Error("settings read failed"));

    createFn();
    await wait();

    expect(mockClientEvent).toHaveBeenCalledOnce();
    const [event, payload] = mockClientEvent.mock.calls[0] as [string, Record<string, unknown>];
    expect(event).toBe("attempt_failed");
    expect(payload.route).toBe("manifest");
    expect(payload.stage).toBe("settings");
    expect(payload.reason_code).toBe("settings_error");
    expect(typeof payload.attempt_id).toBe("string");
    expect((payload.attempt_id as string).length).toBeGreaterThan(0);
  });
});
