// Regression test for issue #429: Create button gives no feedback during generation.
// Tests the PAYWALL_ENABLED=true code path that the existing native tests skip entirely.
//
// These tests verify the session state changes that the UI must expose as feedback:
// - making: true immediately on tap (the button must disable and show "Creating…")
// - made with error note after network failure (the error must surface to the user)
// - paywallError after quota / sign-in signals (the user must see a next step)
import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import { ApiError } from "@/lib/api/client";
import { DEFAULT_VOICE_ID } from "@/lib/voices";

const mockManifest = vi.fn();
const signedInUser = { enabled: true as const, user: { id: "u1", name: "Tim", email: "t@test.com", image: null } };

vi.mock("@/native/src/accountStore", () => ({
  // Signed-in user: spend() never increments used, so quota is never exhausted across tests.
  currentView: () => ({ account: signedInUser, checked: true }),
}));
vi.mock("@/native/src/api", () => ({ api: { manifest: mockManifest, clientEvent: vi.fn().mockResolvedValue(undefined) } }));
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
      voiceId: DEFAULT_VOICE_ID, pace: "slow", tone: "calm",
      speedStep: "slower", cadenceStep: "natural",
    }),
    write: vi.fn().mockResolvedValue(true),
    subscribe: vi.fn().mockReturnValue(() => {}),
  },
}));

type SessionState = {
  making: boolean;
  made: { note: string; recording: unknown; gateBlock?: boolean } | null;
  paywallError: { type: string } | null;
};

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
  leaveFn();
  clearPaywallErrorFn();
  // Drain micro-tasks so any in-flight generate() bails out before the next test.
  await new Promise<void>((r) => setTimeout(r, 20));
});

const rec = () => ({
  audio: new ArrayBuffer(4), mime: "audio/wav",
  lines: ["Tim, breathe in.", "You speak with calm."],
  voiceId: DEFAULT_VOICE_ID, source: "model" as const,
});

// Flush one Promise microtask tick — needed after create() to let settings.read() resolve
// so that api.manifest is called and any deferred callback (e.g. resolveManifest) is set.
const tick = () => Promise.resolve();
const wait = () => new Promise<void>((r) => setTimeout(r, 50));

describe("native create session — PAYWALL_ENABLED=true feedback (issue #429)", () => {
  it("sets making: true synchronously on tap — the button must disable immediately", async () => {
    let resolveManifest!: (v: unknown) => void;
    mockManifest.mockImplementationOnce(
      () => new Promise((r) => { resolveManifest = r; }),
    );

    createFn();

    // State must be making before the API responds — this is what disables the button.
    // The button's disabled check must include c.making; before the fix it did not.
    expect(getCreateState().making).toBe(true);
    expect(getCreateState().made).toBeNull();

    // Let settings.read() micro-task complete so api.manifest is called and
    // resolveManifest is now assigned.
    await tick();
    await tick();

    resolveManifest(rec());
    await wait();
    expect(getCreateState().making).toBe(false);
  });

  it("assert creation request is sent to the API (the tap was not silently dropped)", async () => {
    mockManifest.mockResolvedValueOnce(rec());
    createFn();
    await wait();
    expect(mockManifest).toHaveBeenCalledOnce();
  });

  it("sets made with error note after a network failure — error must surface to user", async () => {
    mockManifest.mockRejectedValueOnce(new Error("Network request failed"));

    createFn();
    await wait();

    const s = getCreateState();
    expect(s.making).toBe(false);
    expect(s.made).not.toBeNull();
    expect(s.made!.note).toMatch(/No connection to Neville/);
    expect(s.made!.recording).toBeNull();
  });

  it("AT-943-2: a daily limit shows the server's words with nothing added", async () => {
    const words = "The limit is 6 recordings a day. Try again after midnight UTC.";
    mockManifest.mockRejectedValueOnce(new ApiError(words, 429, "visitor_full"));

    createFn();
    await wait();

    expect(getCreateState().made!.note).toBe(words);
  });

  it("sets paywallError for 402 no_credits — quota message must surface to user", async () => {
    mockManifest.mockRejectedValueOnce(new ApiError("No credits.", 402, "no_credits"));

    createFn();
    await wait();

    const s = getCreateState();
    expect(s.making).toBe(false);
    expect(s.made).toBeNull();
    expect(s.paywallError?.type).toBe("no_credits");
  });

  it("sets paywallError for 401 sign_in_required — sign-in prompt must surface to user", async () => {
    mockManifest.mockRejectedValueOnce(new ApiError("Sign in.", 401, "sign_in_required"));

    createFn();
    await wait();

    const s = getCreateState();
    expect(s.making).toBe(false);
    expect(s.paywallError?.type).toBe("sign_in");
  });

  it("sets made.gateBlock for content_policy — inline error must stay on Create screen", async () => {
    mockManifest.mockRejectedValueOnce(new ApiError("Not allowed.", 422, "content_policy"));

    createFn();
    await wait();

    const s = getCreateState();
    expect(s.making).toBe(false);
    expect(s.made?.gateBlock).toBe(true);
  });

  it("P1 regression: double-tap before re-render starts only one request and spends one credit", async () => {
    // Two press events can enter go() in the same render cycle before React commits
    // the disabled=true prop. The session guard (state.making check in create()) must
    // reject the second call without spending an extra credit or starting a second request.
    let resolveFirst!: (v: unknown) => void;
    mockManifest.mockImplementationOnce(
      () => new Promise((r) => { resolveFirst = r; }),
    );

    const first = createFn();   // in-flight after this
    const second = createFn();  // must be rejected: making is already true

    expect(first).toBe(true);
    expect(second).toBe(false);  // session guard rejects it
    expect(mockManifest).not.toHaveBeenCalled(); // manifest not yet called (settings.read pending)

    await tick();
    await tick();
    // Now api.manifest has been called — exactly once
    expect(mockManifest).toHaveBeenCalledTimes(1);

    resolveFirst(rec());
    await wait();
  });
});
