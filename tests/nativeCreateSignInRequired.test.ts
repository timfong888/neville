// A signed-out listener on a build that requires sign-in (config/credits.json signInRequired: true).
//
// The Wish screen lets a signed-out listener press Create (two free creations on the device,
// lib/createGate canCreate). The server answers 401 sign_in_required. Before the fix the session
// counted that refused tap as a used free creation, so two refusals showed the "free creations
// used up" gate for recordings that were never made. The screen is covered by
// nativeCreateSignInButton.test.ts; this file covers the session rule.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/client";
import { DEFAULT_VOICE_ID } from "@/lib/voices";

const mockManifest = vi.fn();
const kvStore = new Map<string, string>();
const settingsDefault = { voiceId: DEFAULT_VOICE_ID, pace: "slow", tone: "calm", speedStep: "slower", cadenceStep: "natural" };

vi.mock("@/native/src/accountStore", () => ({
  // Signed out, and the account check has finished.
  currentView: () => ({ account: null, checked: true }),
}));
vi.mock("@/native/src/api", () => ({ api: { manifest: mockManifest, clientEvent: vi.fn().mockResolvedValue(undefined) } }));
vi.mock("@/native/src/config", () => ({ PAYWALL_ENABLED: true, SHOW_VOICE_MODEL: false }));
vi.mock("@/native/src/seams/kv", () => ({
  kv: {
    get: vi.fn(async (k: string) => kvStore.get(k) ?? null),
    set: vi.fn(async (k: string, v: string) => (kvStore.set(k, v), true)),
    remove: vi.fn(async (k: string) => void kvStore.delete(k)),
  },
}));
vi.mock("@/native/src/seams/library", () => ({ library: { save: vi.fn(), subscribe: vi.fn(() => () => {}) } }));
vi.mock("@/native/src/seams/settings", () => ({
  settings: { read: vi.fn().mockResolvedValue(settingsDefault), write: vi.fn().mockResolvedValue(true), subscribe: vi.fn().mockReturnValue(() => {}) },
}));

type S = typeof import("@/native/src/create/session");
let session: S;

beforeAll(async () => {
  session = await import("@/native/src/create/session");
  session.edit({ want: "I am calm and confident" });
});
afterEach(async () => {
  mockManifest.mockReset();
  session.leave();
  session.clearPaywallError();
  await new Promise<void>((r) => setTimeout(r, 20));
});

const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); await new Promise<void>((r) => setTimeout(r, 0)); };

describe("signed out, server requires sign-in", () => {
  it("shows the sign-in state and gives the free creation back (a refused tap is not a creation)", async () => {
    mockManifest.mockRejectedValue(new ApiError("Sign in to create a recording.", 401, "sign_in_required"));
    const before = session.getCreateState().used;

    expect(session.create()).toBe(true);
    await settle();

    const st = session.getCreateState();
    expect(st.making).toBe(false);
    expect(st.paywallError).toEqual({ type: "sign_in" });
    expect(st.used).toBe(before);
  });

  it("two refused taps in a row never reach the free-creations gate", async () => {
    mockManifest.mockRejectedValue(new ApiError("Sign in to create a recording.", 401, "sign_in_required"));
    expect(session.create()).toBe(true);
    await settle();
    session.clearPaywallError();
    expect(session.create()).toBe(true);
    await settle();
    expect(session.getCreateState().gate).toBe(false);
    expect(session.getCreateState().paywallError).toEqual({ type: "sign_in" });
  });
});
