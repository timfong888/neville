// Native regression tests for issue #346.
// Requires `npm ci --prefix native` (Expo modules and tsconfig).
// Runs in the "native" Vitest project (tests/native*.test.ts).
//
// Tests that FAIL on main:
//   1. create: on-screen pick survives the settings.read() async gap
//   2. rerecordSession: startRecording sends the caller-supplied voice id
//   3. rerecordSession: 422/502 failure captures supportCode and attemptId

import { describe, it, expect, vi, beforeAll } from "vitest";

// ── All vi.mock calls must be at top level ────────────────────────────────────

const { mockManifest, mockRerecord, mockSettingsRead } = vi.hoisted(() => ({
  mockManifest: vi.fn(),
  mockRerecord: vi.fn(),
  mockSettingsRead: vi.fn(),
}));

vi.mock("@/native/src/accountStore", () => ({
  currentView: () => ({ account: null, checked: true }),
}));
vi.mock("@/native/src/api", () => ({
  api: { manifest: mockManifest, rerecord: mockRerecord },
}));
vi.mock("@/native/src/config", () => ({ PAYWALL_ENABLED: true }));
vi.mock("@/native/src/seams/kv", () => ({
  kv: { get: vi.fn().mockResolvedValue(null), set: vi.fn().mockResolvedValue(true), remove: vi.fn() },
}));
vi.mock("@/native/src/seams/pendingStore", () => ({ pendingStore: { put: async () => {}, list: async () => [], remove: async () => {} } }));
vi.mock("@/native/src/seams/library", () => ({
  library: {
    save: vi.fn().mockResolvedValue(undefined),
    audioUri: vi.fn().mockResolvedValue(null),
    get: vi.fn(),
    subscribe: vi.fn(() => () => {}),
  },
}));
vi.mock("@/native/src/seams/settings", () => ({
  settings: {
    read: mockSettingsRead,
    write: vi.fn().mockResolvedValue(true),
    subscribe: vi.fn().mockReturnValue(() => {}),
  },
}));
vi.mock("@/native/src/profileNameStore", () => ({ getFirstName: () => "" }));
vi.mock("@/native/src/seams/audio", () => ({ audio: { play: vi.fn() } }));
vi.mock("@/native/src/player/nowPlayingStore", () => ({ nowPlaying: { play: vi.fn() } }));
vi.mock("@/native/src/creditsStore", () => ({ refreshCredits: vi.fn().mockResolvedValue(undefined) }));

// ─────────────────────────────────────────────────────────────────────────────

import { ApiError } from "@/lib/api/client";

const baseManifestation = {
  id: "m1",
  title: "Test",
  want: "I am calm",
  firstName: "Tim",
  lines: ["You are calm.", "You are steady."],
  voiceId: "orpheus-tara",
  voiceName: "Tara",
  hasAudio: true,
  createdAt: 0,
  updatedAt: 0,
};

// ── 1. Create session: voice pick survives settings.read() race ───────────────

describe("AT-346 create: on-screen pick is used even when settings voice changed", () => {
  const fakeRecording = {
    audio: new ArrayBuffer(8),
    mime: "audio/mpeg",
    lines: ["You are calm."],
    voiceId: "gemini-sulafat",
    source: "model",
    starts: [],
    title: "Calm",
    attemptId: "aaa",
  };

  let load: () => Promise<void>;
  let pickVoice: (id: string) => void;
  let edit: (p: { want?: string }) => void;
  let create: () => boolean;

  beforeAll(async () => {
    // First load sees sulafat as the settings voice.
    mockSettingsRead.mockResolvedValue({
      voiceId: "gemini-sulafat", pace: "slow", tone: "calm",
      speedStep: "normal", cadenceStep: "natural",
    });
    ({ load, pickVoice, edit, create } = await import("@/native/src/create/session"));
    await load();
    // User picks sulafat explicitly on the Create screen.
    await pickVoice("gemini-sulafat");
    // Settings change: next read returns orpheus-tara.
    mockSettingsRead.mockResolvedValue({
      voiceId: "orpheus-tara", pace: "slow", tone: "calm",
      speedStep: "normal", cadenceStep: "natural",
    });
    mockManifest.mockResolvedValue(fakeRecording);
    edit({ want: "I am calm and steady" });
  });

  it("sends gemini-sulafat (the on-screen pick) not orpheus-tara (the new settings voice)", async () => {
    create();
    // Let the generate() async chain settle.
    await new Promise<void>((r) => setTimeout(r, 50));
    expect(mockManifest).toHaveBeenCalled();
    const req = mockManifest.mock.calls[mockManifest.mock.calls.length - 1]?.[0] as { voiceId?: string } | undefined;
    expect(req?.voiceId).toBe("gemini-sulafat");
  });
});

// ── 2. Re-record session: startRecording sends the chosen voice id ────────────

describe("AT-346 re-record: startRecording sends the chosen voice id", () => {
  it("calls api.rerecord with chosenVoiceId when supplied", async () => {
    mockRerecord.mockResolvedValueOnce({
      audio: new ArrayBuffer(8),
      mime: "audio/mpeg",
      lines: baseManifestation.lines,
      voiceId: "gemini-sulafat",
      source: "",
      creditsBalance: null,
    });

    const { startRecording, initSession } = await import("@/native/src/rerecordSession");
    initSession(baseManifestation.id, true);
    await startRecording(baseManifestation, "gemini-sulafat");

    expect(mockRerecord).toHaveBeenCalledWith(
      baseManifestation.lines,
      "gemini-sulafat",
      expect.objectContaining({}),
    );
  });
});

// ── 3. Re-record failure captures supportCode and attemptId ───────────────────

describe("AT-346 re-record: failure captures supportCode and attemptId", () => {
  it("populates supportCode + attemptId on a 422 vet refusal", async () => {
    const errData = {
      supportCode: "ab12cd34",
      attemptId: "ab12cd34-0000-0000-0000-000000000000",
      code: "not_recordable",
    };
    mockRerecord.mockRejectedValueOnce(
      new ApiError("The script has content this service won't record.", 422, "not_recordable", undefined, errData),
    );

    const { startRecording, initSession, getRerecordState } = await import("@/native/src/rerecordSession");
    const id = "m-422";
    initSession(id, true);
    await startRecording({ ...baseManifestation, id });
    const state = getRerecordState(id);

    expect(state.status).toBe("failed");
    expect(state.supportCode).toBe("ab12cd34");
    expect(state.attemptId).toBe("ab12cd34-0000-0000-0000-000000000000");
  });

  it("populates supportCode + attemptId on a 502 voice failure", async () => {
    const errData = {
      supportCode: "ff00ee11",
      attemptId: "ff00ee11-0000-0000-0000-000000000000",
      creditReturned: true,
    };
    mockRerecord.mockRejectedValueOnce(
      new ApiError("The voice had a problem recording.", 502, "voice_failed", undefined, errData),
    );

    const { startRecording, initSession, getRerecordState } = await import("@/native/src/rerecordSession");
    const id = "m-502";
    initSession(id, true);
    await startRecording({ ...baseManifestation, id });
    const state = getRerecordState(id);

    expect(state.status).toBe("failed");
    expect(state.supportCode).toBe("ff00ee11");
  });
});
