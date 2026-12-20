// Regression test for issue #435: "Create still produces no manifestation."
//
// The earlier 435 tests cover the timeout and feedback paths. This file proves
// the full happy path that the issue title asks about:
//
//   Create starts → shows the Creating screen → ends in a saved recording
//   → the user can go back and create again without a stale `making` state.
//
// AT-1: create() starts generation and returns true (the router can push /create/script).
// AT-2: after api.manifest resolves with a recording, `made` is non-null with audio.
// AT-3: save() writes to the library and sets `savedId`.
// AT-4: leave() resets state so a second Create is not blocked (the PR 529 fix).
// AT-5: a second create() after leave() starts fresh — no stale making state.
// AT-6: the full round-trip — create, generate, save, leave, create again, generate — works.
import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import { DEFAULT_VOICE_ID } from "@/lib/voices";

const mockManifest = vi.fn();
const mockLibrarySave = vi.fn().mockResolvedValue(undefined);
const mockLibraryGet = vi.fn().mockResolvedValue(null);
const signedInUser = { enabled: true as const, user: { id: "u1", name: "Tim", email: "t@test.com", image: null } };
const settingsDefault = { voiceId: DEFAULT_VOICE_ID, pace: "slow", tone: "calm", speedStep: "slower", cadenceStep: "natural" };

vi.mock("@/native/src/accountStore", () => ({
  currentView: () => ({ account: signedInUser, checked: true }),
}));
vi.mock("@/native/src/api", () => ({ api: { manifest: mockManifest, clientEvent: vi.fn().mockResolvedValue(undefined) } }));
vi.mock("@/native/src/config", () => ({ PAYWALL_ENABLED: true, SHOW_VOICE_MODEL: false }));
vi.mock("@/native/src/seams/kv", () => ({
  kv: { get: vi.fn().mockResolvedValue(null), set: vi.fn().mockResolvedValue(true), remove: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock("@/native/src/seams/library", () => ({
  library: { save: mockLibrarySave, get: mockLibraryGet, subscribe: vi.fn(() => () => {}) },
}));
vi.mock("@/native/src/seams/settings", () => ({
  settings: {
    read: vi.fn().mockResolvedValue(settingsDefault),
    write: vi.fn().mockResolvedValue(true),
    subscribe: vi.fn().mockReturnValue(() => {}),
  },
}));
vi.mock("@/native/src/profileNameStore", () => ({
  getFirstName: vi.fn().mockReturnValue("Tim"),
}));

type SessionState = {
  making: boolean;
  made: { title: string; note: string; recording: { audio: ArrayBuffer; mime: string; voiceId: string; voiceName: string } | null; attemptId?: string } | null;
  savedId: string;
  want: string;
  paywallError: { type: string } | null;
};

let createFn: () => boolean;
let getCreateState: () => SessionState;
let editFn: (p: { want?: string }) => void;
let leaveFn: () => void;
let saveFn: () => Promise<string>;
let clearPaywallErrorFn: () => void;

beforeAll(async () => {
  const session = await import("@/native/src/create/session");
  createFn = session.create;
  getCreateState = session.getCreateState as () => SessionState;
  editFn = session.edit;
  leaveFn = session.leave;
  saveFn = session.save;
  clearPaywallErrorFn = session.clearPaywallError;
});

// rec() omits scriptMode (undefined = enhance mode); made.note will be "".
const rec = () => ({
  audio: new ArrayBuffer(4),
  mime: "audio/wav",
  lines: ["Tim, breathe in.", "You speak with calm."],
  voiceId: DEFAULT_VOICE_ID,
  source: "model" as const,
  title: "Calm and confident",
  scriptMode: undefined,
});

const tick = () => Promise.resolve();
const wait = () => new Promise<void>((r) => setTimeout(r, 50));

afterEach(async () => {
  mockManifest.mockReset();
  mockLibrarySave.mockClear();
  mockLibraryGet.mockReset().mockResolvedValue(null);
  leaveFn();
  clearPaywallErrorFn();
  editFn({ want: "" });
  await wait(); // 50 ms — matches the test settle window
});

describe("issue #435: Create produces a manifestation — full happy path (regression)", () => {
  it("AT-1: create() returns true for a valid wish and sets making=true (router can push /create/script)", async () => {
    // Fake timers prevent the production 90s AbortController timer from leaking
    // when mockManifest hangs indefinitely.
    vi.useFakeTimers();
    try {
      editFn({ want: "I am calm and confident" });
      mockManifest.mockImplementationOnce(() => new Promise(() => {})); // hang

      const started = createFn();

      expect(started).toBe(true);
      expect(getCreateState().making).toBe(true);
      expect(getCreateState().made).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("AT-2: after api.manifest resolves, made is set with a recording (audio is present)", async () => {
    editFn({ want: "I am calm and confident" });
    mockManifest.mockResolvedValueOnce(rec());

    createFn();
    await wait();

    const s = getCreateState();
    expect(s.making).toBe(false);
    expect(s.made).not.toBeNull();
    expect(s.made!.recording).not.toBeNull();
    expect(s.made!.recording!.audio.byteLength).toBeGreaterThan(0);
    expect(s.made!.recording!.mime).toBe("audio/wav");
    expect(s.made!.recording!.voiceId).toBe(DEFAULT_VOICE_ID);
    expect(s.made!.title).toBe("Calm and confident");
    expect(s.made!.note).toBe(""); // scriptMode undefined → enhance path → note is ""
  });

  it("AT-3: save() writes the recording to the library and sets savedId", async () => {
    editFn({ want: "I am calm and confident" });
    mockManifest.mockResolvedValueOnce(rec());

    createFn();
    await wait();

    expect(getCreateState().savedId).toBe("");

    const id = await saveFn();

    expect(id).toBeTruthy();
    expect(getCreateState().savedId).toBe(id);
    expect(mockLibrarySave).toHaveBeenCalledOnce();
    const savedItem = mockLibrarySave.mock.calls[0][0];
    expect(savedItem.title).toBe("Calm and confident");
    expect(savedItem.lines).toEqual(["Tim, breathe in.", "You speak with calm."]);
    expect(savedItem.hasAudio).toBe(true);
    expect(savedItem.firstName).toBe("Tim"); // getFirstName() mock returns "Tim"
  });

  it("AT-4: leave() resets making, made, and savedId — the PR 529 fix", async () => {
    editFn({ want: "I am calm and confident" });
    mockManifest.mockResolvedValueOnce(rec());

    createFn();
    await wait();
    await saveFn();

    expect(getCreateState().making).toBe(false);
    expect(getCreateState().made).not.toBeNull();
    expect(getCreateState().savedId).not.toBe("");

    leaveFn();

    expect(getCreateState().making).toBe(false);
    expect(getCreateState().made).toBeNull();
    expect(getCreateState().savedId).toBe("");
  });

  it("AT-5: a second create() after leave() starts fresh — no stale making blocks the tap", async () => {
    editFn({ want: "I am calm and confident" });
    mockManifest.mockResolvedValueOnce(rec());
    createFn();
    await wait();

    leaveFn();

    editFn({ want: "I am healthy and strong" });
    mockManifest.mockResolvedValueOnce({
      ...rec(),
      title: "Healthy and strong",
      lines: ["Tim, feel the strength.", "Every cell is alive."],
    });

    const secondStarted = createFn();

    expect(secondStarted).toBe(true);
    expect(getCreateState().making).toBe(true);

    await wait();

    expect(getCreateState().making).toBe(false);
    expect(getCreateState().made).not.toBeNull();
    expect(getCreateState().made!.recording).not.toBeNull();
    expect(getCreateState().made!.title).toBe("Healthy and strong");
  });

  it("AT-6: full round-trip — create, save, leave, create again — both recordings complete", async () => {
    // First creation
    editFn({ want: "I am calm and confident" });
    mockManifest.mockResolvedValueOnce(rec());

    expect(createFn()).toBe(true);
    await wait();
    expect(getCreateState().made!.recording).not.toBeNull();

    const firstId = await saveFn();
    expect(firstId).toBeTruthy();
    expect(mockLibrarySave).toHaveBeenCalledTimes(1);

    // Navigate back — calls leave()
    leaveFn();
    expect(getCreateState().making).toBe(false);
    expect(getCreateState().made).toBeNull();

    // Second creation
    editFn({ want: "I am successful" });
    mockManifest.mockResolvedValueOnce({
      ...rec(),
      title: "Success",
      lines: ["Tim, success is yours.", "Every door opens."],
    });

    expect(createFn()).toBe(true);
    await wait();
    expect(getCreateState().made!.recording).not.toBeNull();
    expect(getCreateState().made!.title).toBe("Success");

    const secondId = await saveFn();
    expect(secondId).toBeTruthy();
    // newId() calls crypto.randomUUID(); IDs are distinct as long as crypto is not deterministically stubbed
    expect(secondId).not.toBe(firstId);
    expect(mockLibrarySave).toHaveBeenCalledTimes(2);
  });
});
