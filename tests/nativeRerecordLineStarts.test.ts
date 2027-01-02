/**
 * Re-record session must persist lineStarts (and lineEnds) from the server
 * response into the saved Manifestation, matching the Create flow.
 *
 * Without the fix, rerecordSession.ts:86 builds the updated Manifestation
 * without copying r.starts → lineStarts, so the spoken-line panel drifts
 * on every re-recorded item (focusFrame falls back to a character-count
 * estimate).
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const mockLibrarySave = vi.hoisted(() => vi.fn());
const mockRerecord = vi.hoisted(() => vi.fn());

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

import type { Manifestation } from "@/lib/library/model";

const baseM: Manifestation = {
  id: "m-ls-1",
  title: "Morning focus",
  want: "focused mornings",
  firstName: "Alex",
  lines: ["You breathe in.", "The day is yours."],
  voiceId: "heygen-bram",
  voiceName: "Bram",
  hasAudio: true,
  createdAt: 1000,
  updatedAt: 1000,
};

function rerecordReply(opts: { starts?: number[]; lineEnds?: number[] } = {}) {
  return {
    audio: new ArrayBuffer(512),
    mime: "audio/mpeg",
    lines: baseM.lines,
    voiceId: "heygen-bram",
    source: "model",
    creditsBalance: null,
    ...(opts.starts !== undefined ? { starts: opts.starts } : {}),
    ...(opts.lineEnds !== undefined ? { lineEnds: opts.lineEnds } : {}),
  };
}

beforeEach(() => {
  mockRerecord.mockReset();
  mockLibrarySave.mockReset().mockResolvedValue(undefined);
  vi.resetModules();
});

describe("re-record session persists lineStarts and lineEnds from the server response", () => {
  it("saves lineStarts when the server returns starts (fails without the fix)", async () => {
    const starts = [0, 0.52];
    mockRerecord.mockResolvedValueOnce(rerecordReply({ starts }));

    const { startRecording, initSession } = await import("@/native/src/rerecordSession");
    initSession(baseM.id, true);
    await startRecording(baseM);

    expect(mockLibrarySave).toHaveBeenCalledTimes(1);
    const [saved] = mockLibrarySave.mock.calls[0] as [Manifestation, unknown];
    expect(saved.lineStarts).toEqual(starts);
  });

  it("saves lineEnds when the server returns lineEnds", async () => {
    const lineEnds = [0.48, 0.95];
    mockRerecord.mockResolvedValueOnce(rerecordReply({ starts: [0, 0.52], lineEnds }));

    const { startRecording, initSession } = await import("@/native/src/rerecordSession");
    const id = "m-ls-2";
    initSession(id, true);
    await startRecording({ ...baseM, id });

    expect(mockLibrarySave).toHaveBeenCalledTimes(1);
    const [saved] = mockLibrarySave.mock.calls[0] as [Manifestation, unknown];
    expect(saved.lineEnds).toEqual(lineEnds);
  });

  it("clears stale lineStarts when server does not return starts (fresh item)", async () => {
    mockRerecord.mockResolvedValueOnce(rerecordReply()); // no starts

    const { startRecording, initSession } = await import("@/native/src/rerecordSession");
    const id = "m-ls-3";
    initSession(id, true);
    await startRecording({ ...baseM, id, lineStarts: [0, 0.52] }); // pre-existing timing

    expect(mockLibrarySave).toHaveBeenCalledTimes(1);
    const [saved] = mockLibrarySave.mock.calls[0] as [Manifestation, unknown];
    expect(saved.lineStarts).toBeUndefined(); // must be cleared, not stale
  });

  it("saves lineEnds when server returns lineEnds but no lineStarts", async () => {
    const lineEnds = [0.48, 0.95];
    mockRerecord.mockResolvedValueOnce(rerecordReply({ lineEnds })); // no starts, only lineEnds

    const { startRecording, initSession } = await import("@/native/src/rerecordSession");
    const id = "m-ls-ends-only";
    initSession(id, true);
    await startRecording({ ...baseM, id });

    expect(mockLibrarySave).toHaveBeenCalledTimes(1);
    const [saved] = mockLibrarySave.mock.calls[0] as [Manifestation, unknown];
    expect(saved.lineStarts).toBeUndefined();
    expect(saved.lineEnds).toEqual(lineEnds); // lineEnds saved independently of lineStarts
  });

  it("clears stale lineEnds when server returns starts but no lineEnds", async () => {
    mockRerecord.mockResolvedValueOnce(rerecordReply({ starts: [0, 0.52] })); // no lineEnds

    const { startRecording, initSession } = await import("@/native/src/rerecordSession");
    const id = "m-ls-stale-ends";
    initSession(id, true);
    await startRecording({ ...baseM, id, lineEnds: [0.48, 0.95] }); // pre-existing lineEnds

    expect(mockLibrarySave).toHaveBeenCalledTimes(1);
    const [saved] = mockLibrarySave.mock.calls[0] as [Manifestation, unknown];
    expect(saved.lineStarts).toEqual([0, 0.52]);
    expect(saved.lineEnds).toBeUndefined(); // stale lineEnds must be cleared
  });

  it("omits lineStarts when starts length does not match lines length", async () => {
    mockRerecord.mockResolvedValueOnce(rerecordReply({ starts: [0] })); // 1 instead of 2

    const { startRecording, initSession } = await import("@/native/src/rerecordSession");
    const id = "m-ls-mismatch";
    initSession(id, true);
    await startRecording({ ...baseM, id, lineStarts: [0, 0.52] });

    expect(mockLibrarySave).toHaveBeenCalledTimes(1);
    const [saved] = mockLibrarySave.mock.calls[0] as [Manifestation, unknown];
    expect(saved.lineStarts).toBeUndefined();
  });

  it("saves lineStarts when server returns more lines than the original manifest", async () => {
    const newLines = [...baseM.lines, "And you are free."];
    const starts = [0, 0.52, 0.91];
    mockRerecord.mockResolvedValueOnce({ ...rerecordReply({ starts }), lines: newLines });

    const { startRecording, initSession } = await import("@/native/src/rerecordSession");
    const id = "m-ls-more-lines";
    initSession(id, true);
    await startRecording({ ...baseM, id });

    expect(mockLibrarySave).toHaveBeenCalledTimes(1);
    const [saved] = mockLibrarySave.mock.calls[0] as [Manifestation, unknown];
    expect(saved.lineStarts).toEqual(starts); // passes only when guard uses r.lines.length
  });

  it("omits lineEnds when length does not match transcript lines", async () => {
    mockRerecord.mockResolvedValueOnce(rerecordReply({ starts: [0.1, 0.5], lineEnds: [0.48] })); // lineEnds has 1 element, transcript has 2

    const { startRecording, initSession } = await import("@/native/src/rerecordSession");
    const id = "m-ls-ends-mismatch";
    initSession(id, true);
    await startRecording({ ...baseM, id, lineEnds: [0.48, 0.95] }); // pre-existing lineEnds

    expect(mockLibrarySave).toHaveBeenCalledTimes(1);
    const [saved] = mockLibrarySave.mock.calls[0] as [Manifestation, unknown];
    expect(saved.lineEnds).toBeUndefined();
  });
});
