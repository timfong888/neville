// Regression for PR #696: when settings.read() throws in the PAYWALL path,
// the outer catch block must set supportCode on `made` and emit attempt_failed
// so the failure is tracked in Redis.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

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
  // mockClear preserves the mockResolvedValue implementation so the .catch() chain
  // in session.ts does not throw "Cannot read properties of undefined" between tests.
  mockClientEvent.mockClear();
  mockSettingsRead.mockResolvedValue({
    voiceId: "voice-1", pace: "slow", tone: "calm", speedStep: "slower", cadenceStep: "natural",
  });
  leaveFn();
  clearPaywallErrorFn();
  await new Promise<void>((r) => setTimeout(r, 20));
});

const wait = () => new Promise<void>((r) => setTimeout(r, 50));

describe("696 — session.ts outer catch (settings-read failure)", () => {
  it("sets supportCode on made when settings.read() throws", async () => {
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

  it("emits attempt_failed clientEvent with stage=settings when settings.read() throws", async () => {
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
