// Regression test for issue #435: "Create still produces no manifestation."
//
// Root cause: api.manifest had no client-side timeout. With PAYWALL_ENABLED=true,
// navigation only fires when c.made is set. If the API hangs indefinitely, c.made is
// never set and the Create screen stays frozen forever with no feedback or retry path.
//
// Fix: a 90-second AbortController in generate() wraps the api.manifest call and
// aborts the fetch, building a failed Made so the useEffect can navigate to the script
// screen and show the error. The timer starts AFTER settings.read() so local storage
// latency is excluded; 90 s gives ~38 s for upload + audio-body download after the
// server's ~52 s voice budget (maxDuration 60 s).
//
// AT-1 fails without the fix (c.made stays null, navigation never fires after a hang).
// AT-2 verifies the error message tells the user to check their balance.
// AT-3 verifies the AbortController does not fire before 90 s.
// AT-4 verifies settings.read() rejection does not leave making=true forever.
import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import { DEFAULT_VOICE_ID } from "@/lib/voices";
import { ApiError } from "@/lib/api/client";

const mockManifest = vi.fn();
const settingsDefault = { voiceId: DEFAULT_VOICE_ID, pace: "slow", tone: "calm", speedStep: "slower", cadenceStep: "natural" };
const mockSettingsRead = vi.fn().mockResolvedValue(settingsDefault);
const signedInUser = { enabled: true as const, user: { id: "u1", name: "Tim", email: "t@test.com", image: null } };

vi.mock("@/native/src/accountStore", () => ({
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
    read: mockSettingsRead,
    write: vi.fn().mockResolvedValue(true),
    subscribe: vi.fn().mockReturnValue(() => {}),
  },
}));

type SessionState = {
  making: boolean;
  made: { note: string; lines: string[]; recording: unknown; gateBlock?: boolean } | null;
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
  mockSettingsRead.mockClear();
  leaveFn();
  clearPaywallErrorFn();
  vi.useRealTimers();
  await new Promise<void>((r) => setTimeout(r, 20));
});

// A mock that hangs until the AbortSignal fires, then rejects with AbortError.
// This mirrors how the real fetch() behaves when an AbortController aborts it.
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

// Two Promise.resolve() ticks let the settings.read() microtask resolve so api.manifest is called.
const tick = () => Promise.resolve();

describe("issue #435: Create produces nothing — 90s client timeout (regression)", () => {
  it("AT-1: c.made is set after 90s when api.manifest never resolves — navigation can proceed", async () => {
    // Before fix: api.manifest had no timeout. c.made stayed null forever and
    // the useEffect navigation never fired.
    // After fix: AbortController fires after 90 s; catch builds a failed Made.
    vi.useFakeTimers();
    mockManifest.mockImplementationOnce(hangUntilAborted);

    createFn();
    expect(getCreateState().making).toBe(true);
    expect(getCreateState().made).toBeNull();

    // Let settings.read() micro-tasks complete so api.manifest is called
    await tick();
    await tick();

    // Advance clock past the 90 s AbortController timeout
    await vi.advanceTimersByTimeAsync(90_001);

    // After fix: AbortError → non-paywall error path → failed Made is built
    expect(getCreateState().making).toBe(false);
    expect(getCreateState().made).not.toBeNull();
  });

  it("AT-2: timeout note tells the user to check their balance — no false refund claim", async () => {
    // The client gives up at 90 s, but the server (maxDuration 60 s) may still have
    // charged a credit. The note must NOT claim the credit is returned automatically
    // (no server-side refund on client abort) and must direct the user to their balance.
    vi.useFakeTimers();
    mockManifest.mockImplementationOnce(hangUntilAborted);

    createFn();
    await tick();
    await tick();
    await vi.advanceTimersByTimeAsync(90_001);

    const s = getCreateState();
    expect(s.made).not.toBeNull();
    expect(s.made!.note).toMatch(/check your balance/i);
    // The failed Made has no recording so the script screen shows the note
    expect(s.made!.recording).toBeNull();
    expect(s.made!.lines).toEqual([]);
    expect(s.made!.note).not.toContain("general version");
  });

  it.each(["content_policy", "not_recordable", "voice_failed", "adult_writer_unavailable"])("does not expose script lines after %s", async (code) => {
    mockManifest.mockRejectedValueOnce(new ApiError("Try again.", 502, code, ["Do not play this."]));
    createFn();
    await tick();
    await tick();
    await tick();
    expect(getCreateState().making).toBe(false);
    expect(getCreateState().made).toMatchObject({ lines: [], recording: null, note: "Try again." });
  });

  it("does not create a device script after both network attempts fail", async () => {
    mockManifest.mockRejectedValue(new TypeError("offline"));
    createFn();
    await tick();
    await tick();
    await tick();
    await tick();
    expect(getCreateState().making).toBe(false);
    expect(getCreateState().made).toMatchObject({
      lines: [],
      recording: null,
      note: "No connection to Neville. Check your signal, then try again.",
    });
  });

  it("AT-3: c.made is null before 90s — the AbortController does not fire prematurely", async () => {
    vi.useFakeTimers();
    mockManifest.mockImplementationOnce(hangUntilAborted);

    createFn();
    await tick();
    await tick();

    // 89 seconds — AbortController has not fired yet
    await vi.advanceTimersByTimeAsync(89_000);

    expect(getCreateState().made).toBeNull();
    expect(getCreateState().making).toBe(true);
  });

  it("AT-4: settings.read() rejection sets making=false — a failed local read cannot leave the screen frozen", async () => {
    // settings.read() reads local KV; it can reject in private mode or when storage is full.
    // The catch must handle this and set making=false with a failed Made.
    mockSettingsRead.mockRejectedValueOnce(new Error("storage unavailable"));

    createFn();
    expect(getCreateState().making).toBe(true);

    // Allow the rejection microtask to propagate through generate()
    await tick();
    await tick();

    expect(getCreateState().making).toBe(false);
    expect(getCreateState().made).not.toBeNull();
    expect(getCreateState().made!.recording).toBeNull();
    expect(getCreateState().made!.lines).toEqual([]);
  });
});
