/**
 * AT-725 follow-up: re-record session saves the voice the server actually used.
 *
 * The dedicated adult voice (orpheus-tara) is picker-hidden (`enabled: false`).
 * Before the fix, `resolveVoice(r.voiceId)` fell back to the default voice, so
 * the library entry was saved under the wrong id/name. The fix switches to
 * `describeVoice`, which looks up ALL_VOICES and keeps the actual voice.
 *
 * This test fails on the head before the fix.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

// ── All vi.mock calls must be at top level ────────────────────────────────────

const mockLibrarySave = vi.fn().mockResolvedValue(undefined);
const mockRerecord = vi.fn();

vi.mock("@/native/src/api", () => ({ api: { rerecord: mockRerecord } }));
vi.mock("@/native/src/config", () => ({ PAYWALL_ENABLED: false }));
vi.mock("@/native/src/seams/kv", () => ({
  kv: { get: vi.fn().mockResolvedValue(null), set: vi.fn().mockResolvedValue(true), remove: vi.fn() },
}));
vi.mock("@/native/src/seams/pendingStore", () => ({ pendingStore: { put: async () => {}, list: async () => [], remove: async () => {} } }));
vi.mock("@/native/src/seams/library", () => ({
  library: {
    save: mockLibrarySave,
    audioUri: vi.fn().mockResolvedValue(null),
    get: async () => baseM,
    subscribe: vi.fn(() => () => {}),
  },
}));
vi.mock("@/native/src/seams/audio", () => ({ audio: { play: vi.fn() } }));
vi.mock("@/native/src/player/nowPlayingStore", () => ({ nowPlaying: { play: vi.fn() } }));
vi.mock("@/native/src/creditsStore", () => ({ refreshCredits: vi.fn().mockResolvedValue(undefined) }));

// ─────────────────────────────────────────────────────────────────────────────

import { ALL_VOICES, DEFAULT_VOICE_ID } from "@/lib/voices";
import type { Manifestation } from "@/lib/library/model";

const DEDICATED_ID = "orpheus-tara";
const dedicated = ALL_VOICES.find((v) => v.id === DEDICATED_ID);

const baseM: Manifestation = {
  id: "m-rr-1",
  title: "Evening calm",
  want: "a calm evening",
  firstName: "Sam",
  lines: ["You breathe out.", "The evening holds you."],
  voiceId: "heygen-bram",
  voiceName: "Bram",
  hasAudio: true,
  createdAt: 1000,
  updatedAt: 1000,
};

function rerecordReply(voiceId: string) {
  return {
    audio: new ArrayBuffer(512),
    mime: "audio/mpeg",
    lines: baseM.lines,
    voiceId,
    source: "model",
    creditsBalance: null,
  };
}

beforeEach(() => {
  mockRerecord.mockReset();
  mockLibrarySave.mockReset().mockResolvedValue(undefined);
});

describe("AT-725 follow-up: rerecordSession saves the voice the server actually used", () => {
  it("dedicated voice is picker-hidden (precondition)", () => {
    expect(dedicated).toBeTruthy();
    expect(dedicated?.enabled).toBe(false);
    expect(DEDICATED_ID).not.toBe(DEFAULT_VOICE_ID);
  });

  it("saves voiceId and voiceName from the dedicated adult voice (fails without describeVoice fix)", async () => {
    mockRerecord.mockResolvedValueOnce(rerecordReply(DEDICATED_ID));

    const { startRecording, initSession } = await import("@/native/src/rerecordSession");
    initSession(baseM.id, true);
    await startRecording(baseM);

    expect(mockLibrarySave).toHaveBeenCalledTimes(1);
    const [saved] = mockLibrarySave.mock.calls[0] as [Manifestation];
    expect(saved.voiceId).toBe(DEDICATED_ID);
    expect(saved.voiceName).toBe(dedicated?.name);
  });

  it("an ordinary enabled voice is still saved under its own id (regression guard)", async () => {
    mockRerecord.mockResolvedValueOnce(rerecordReply("heygen-bram"));

    const { startRecording, initSession } = await import("@/native/src/rerecordSession");
    const id = "m-rr-2";
    initSession(id, true);
    await startRecording({ ...baseM, id });

    expect(mockLibrarySave).toHaveBeenCalledTimes(1);
    const [saved] = mockLibrarySave.mock.calls[0] as [Manifestation];
    expect(saved.voiceId).toBe("heygen-bram");
  });

  it("identifies an edited Library script whose older audio is still saved", async () => {
    mockRerecord.mockResolvedValueOnce(rerecordReply(DEFAULT_VOICE_ID));
    const { startRecording, initSession } = await import("@/native/src/rerecordSession");
    const m = { ...baseM, id: "pending-script-edit", hasUnrecordedEdit: true };
    initSession(m.id, true, true);
    await startRecording(m, "gemini-charon");

    const [lines, voice, options] = mockRerecord.mock.calls[0];
    expect(lines).toEqual(m.lines);
    expect(voice).toBe("gemini-charon");
    expect(options).toMatchObject({ hadRecording: true, hasUnrecordedEdit: true, originalVoiceId: m.voiceId });
    expect(options).not.toHaveProperty("originalLines");
    expect(mockLibrarySave).toHaveBeenCalledWith(
      expect.objectContaining({ voiceId: DEFAULT_VOICE_ID, hasUnrecordedEdit: false }),
      expect.anything(),
    );
  });

  it("AT-707-tone: saves selected tone in the updated recording so reopening the Voice tab initialises correctly", async () => {
    mockRerecord.mockResolvedValueOnce(rerecordReply("heygen-bram"));

    const { startRecording, initSession } = await import("@/native/src/rerecordSession");
    const id = "m-rr-tone";
    initSession(id, true);
    // Caller passes the new tone selection as part of the manifestation (matches library/[id].tsx:429).
    await startRecording({ ...baseM, id, tone: "sleep" as const });

    expect(mockLibrarySave).toHaveBeenCalledTimes(1);
    const [saved] = mockLibrarySave.mock.calls[0] as [Manifestation];
    expect(saved.tone).toBe("sleep");
  });
});
