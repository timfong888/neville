// Regression: PAYWALL path in native/src/create/session.ts must thread ApiError.data.hint
// through to Made.hint (issue #253). The lib/create.ts path is already tested in
// 694-create-retry.test.ts; this file covers the separate code path at session.ts:247
// that constructs Made directly instead of calling makeManifestation.

import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/client";

const mockManifest = vi.fn();
const mockClientEvent = vi.fn().mockResolvedValue(undefined);

vi.mock("@/native/src/config", () => ({
  PAYWALL_ENABLED: true,
  API_URL: "",
  appVersion: "test",
  nativeBuildVersion: "test",
  gitSha: "test",
  SHOW_VOICE_MODEL: false,
  RC_IOS_KEY: "",
}));

vi.mock("@/native/src/api", () => ({
  api: {
    manifest: (...args: unknown[]) => mockManifest(...args),
    clientEvent: (...args: unknown[]) => mockClientEvent(...args),
  },
}));

vi.mock("@/native/src/seams/settings", () => ({
  settings: {
    read: vi.fn().mockResolvedValue({
      voiceId: "",
      speedStep: "regular",
      cadenceStep: "regular",
      pace: "regular",
      tone: "balanced",
    }),
    write: vi.fn().mockResolvedValue(true),
    useSettings: vi.fn().mockReturnValue({ settings: {}, ready: true }),
  },
}));

vi.mock("@/native/src/seams/kv", () => ({
  kv: {
    get: vi.fn().mockResolvedValue(null),
    set: vi.fn().mockResolvedValue(true),
    remove: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("@/native/src/seams/library", () => ({
  library: {
    save: vi.fn(),
    load: vi.fn().mockResolvedValue([]),
    watch: vi.fn().mockReturnValue(() => {}),
  },
}));

vi.mock("@/native/src/profileNameStore", () => ({
  getFirstName: () => "Alex",
  useName: vi.fn().mockReturnValue("Alex"),
}));

vi.mock("@/native/src/accountStore", () => ({
  currentView: () => ({ account: null, checked: true }),
  useAccount: vi.fn().mockReturnValue(null),
  refreshAccount: vi.fn(),
}));

import { create, edit, getCreateState, leave } from "@/native/src/create/session";

describe("#253 — PAYWALL path: session.ts hint extraction", () => {
  afterEach(() => {
    leave();
    vi.clearAllMocks();
  });

  it("sets made.hint from ApiError.data.hint on the PAYWALL path", async () => {
    mockManifest.mockRejectedValueOnce(
      new ApiError(
        "Voice provider is unavailable.",
        502,
        "voice_failed",
        undefined,
        { hint: "Provider issues usually clear quickly — tap Retry." },
      ),
    );

    edit({ want: "I am calm and confident" });
    create();

    await vi.waitFor(() => {
      expect(getCreateState().making).toBe(false);
    }, { timeout: 5000 });

    expect(getCreateState().made?.hint).toBe("Provider issues usually clear quickly — tap Retry.");
  });

  it("does not set made.hint when ApiError carries no hint", async () => {
    mockManifest.mockRejectedValueOnce(
      new ApiError("Voice provider is unavailable.", 502, "voice_failed"),
    );

    edit({ want: "I am calm and confident" });
    create();

    await vi.waitFor(() => {
      expect(getCreateState().making).toBe(false);
    }, { timeout: 5000 });

    expect(getCreateState().made?.hint).toBeUndefined();
  });
});
