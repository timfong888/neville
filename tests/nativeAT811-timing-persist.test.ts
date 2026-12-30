/**
 * AT-811: Persistence of measured audio timing on re-record and undo (SAT-811).
 *
 * Covers the two flows the prior acceptance tests did not reach:
 *   1. updateMade with timing data stores audioStarts/audioEnds in state.made
 *   2. updateMade when savedId is set writes lineStarts/lineEnds to library.save
 *   3. Undo (updateMade with prevMade.recording.audioStarts/audioEnds) restores timing
 */

import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import { DEFAULT_VOICE_ID } from "@/lib/voices";
import type { Manifestation } from "@/lib/library/model";

// ── All vi.mock calls must precede imports ────────────────────────────────────

const mockLibrarySave = vi.fn().mockResolvedValue(undefined);
// Holds, with its audio, whatever save() was given. mockReset() goes back to this.
const mockLibraryGet = vi.fn(async (id: string) => mockLibrarySave.mock.calls.find(([m]) => m.id === id)?.[0] ?? null);
const mockManifest = vi.fn();

vi.mock("@/native/src/accountStore", () => ({
  currentView: () => ({
    account: { enabled: true as const, user: { id: "u1", name: "Tim", email: "t@test.com", image: null } },
    checked: true,
  }),
}));
vi.mock("@/native/src/api", () => ({
  api: { manifest: mockManifest, clientEvent: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock("@/native/src/config", () => ({ PAYWALL_ENABLED: true, SHOW_VOICE_MODEL: false }));
vi.mock("@/native/src/seams/kv", () => ({
  kv: { get: vi.fn().mockResolvedValue(null), set: vi.fn().mockResolvedValue(true), remove: vi.fn() },
}));
vi.mock("@/native/src/seams/library", () => ({
  library: { save: mockLibrarySave, get: mockLibraryGet, subscribe: vi.fn(() => () => {}) },
}));
vi.mock("@/native/src/seams/settings", () => ({
  settings: {
    read: vi.fn().mockResolvedValue({
      voiceId: DEFAULT_VOICE_ID, speedStep: "normal", cadenceStep: "natural",
      tone: "calm", pace: "normal",
    }),
    write: vi.fn().mockResolvedValue(true),
    subscribe: vi.fn().mockReturnValue(() => {}),
  },
}));

// ─────────────────────────────────────────────────────────────────────────────

type SessionMod = typeof import("@/native/src/create/session");

let session: SessionMod;

const LINES = ["You breathe out.", "The evening holds you."];
const STARTS = [0, 0.45];
const ENDS = [0.43, 0.9];

function manifestReply(overrides: object = {}) {
  return {
    audio: new ArrayBuffer(512),
    mime: "audio/mpeg",
    lines: LINES,
    voiceId: DEFAULT_VOICE_ID,
    source: "model" as const,
    starts: STARTS,
    lineEnds: ENDS,
    ...overrides,
  };
}

const baseM: Partial<Manifestation> = {
  id: "m-811-1",
  title: "Evening calm",
  want: "a calm evening",
  firstName: "Tim",
  lines: LINES,
  voiceId: DEFAULT_VOICE_ID,
  voiceName: "Default",
  hasAudio: true,
  createdAt: 1000,
  updatedAt: 1000,
  lineStarts: STARTS,
  lineEnds: ENDS,
};

const wait = () => new Promise<void>((r) => setTimeout(r, 50));
const tick = () => Promise.resolve();

beforeAll(async () => {
  session = await import("@/native/src/create/session");
  session.edit({ want: "I am calm and confident" });
});

afterEach(async () => {
  mockManifest.mockReset();
  mockLibraryGet.mockReset();
  mockLibrarySave.mockReset().mockResolvedValue(undefined);
  session.leave();
  session.clearPaywallError();
  await new Promise<void>((r) => setTimeout(r, 20));
});

// Helper: run create() and wait for state.made to be populated
async function createAndWait(reply: object = {}) {
  mockManifest.mockResolvedValueOnce(manifestReply(reply));
  session.create();
  await tick();
  await tick();
  await wait();
}

// ── 1: updateMade stores audioStarts / audioEnds in state.made ───────────────

describe("AT-811: updateMade stores measured timing in state.made", () => {
  it("audioStarts and audioEnds are stored after re-record with timing from server", async () => {
    await createAndWait();
    expect(session.getCreateState().made).not.toBeNull();

    const newAudio = new ArrayBuffer(256);
    const newStarts = [0, 0.4];
    const newEnds = [0.38, 0.85];

    await session.updateMade(newAudio, "audio/mpeg", DEFAULT_VOICE_ID, LINES, newStarts, newEnds);

    const rec = session.getCreateState().made?.recording;
    expect(rec?.audioStarts).toEqual(newStarts);
    expect(rec?.audioEnds).toEqual(newEnds);
    expect(rec?.starts).toEqual(newStarts);
  });

  it("without timing args, updateMade uses character-count estimate for starts", async () => {
    await createAndWait();

    const newAudio = new ArrayBuffer(256);
    await session.updateMade(newAudio, "audio/mpeg", DEFAULT_VOICE_ID, LINES);

    const rec = session.getCreateState().made?.recording;
    expect(rec?.audioStarts).toBeUndefined();
    expect(rec?.audioEnds).toBeUndefined();
    expect(Array.isArray(rec?.starts)).toBe(true);
    expect(rec?.starts?.length).toBe(LINES.length);
  });
});

// ── 2: updateMade writes lineStarts / lineEnds to library when savedId is set ─

describe("AT-811: updateMade persists measured timing to library on re-record", () => {
  it("library.save receives lineStarts and lineEnds when updateMade is called after save()", async () => {
    await createAndWait();

    // Save to library so savedId is set
    mockLibrarySave.mockResolvedValueOnce(undefined); // for initial save()
    await session.save();
    expect(session.getCreateState().savedId).not.toBe("");

    // Prepare mock for the updateMade library.save call
    mockLibraryGet.mockResolvedValueOnce({ ...baseM });
    mockLibrarySave.mockResolvedValueOnce(undefined);

    const newStarts = [0, 0.42];
    const newEnds = [0.4, 0.88];
    await session.updateMade(new ArrayBuffer(256), "audio/mpeg", DEFAULT_VOICE_ID, LINES, newStarts, newEnds);

    // library.save is called twice: once for save(), once for updateMade.
    // The updateMade call is the last one and carries the new timing.
    expect(mockLibrarySave.mock.calls.length).toBeGreaterThanOrEqual(2);
    const lastCall = mockLibrarySave.mock.calls[mockLibrarySave.mock.calls.length - 1];
    const [saved] = lastCall as [Manifestation];
    expect(saved.lineStarts).toEqual(newStarts);
    expect(saved.lineEnds).toEqual(newEnds);
  });

  it("library.save does not include lineStarts/lineEnds when updateMade has no timing", async () => {
    await createAndWait();

    mockLibrarySave.mockResolvedValueOnce(undefined);
    await session.save();

    mockLibraryGet.mockResolvedValueOnce({ ...baseM, lineStarts: undefined, lineEnds: undefined });
    mockLibrarySave.mockResolvedValueOnce(undefined);

    // Re-record without timing (no starts / lineEnds)
    await session.updateMade(new ArrayBuffer(256), "audio/mpeg", DEFAULT_VOICE_ID, LINES);

    const saveArgs = mockLibrarySave.mock.calls;
    const updateCall = saveArgs[saveArgs.length - 1];
    const [saved] = updateCall as [Manifestation];
    expect(saved.lineStarts).toBeUndefined();
    expect(saved.lineEnds).toBeUndefined();
  });

  it("library.save clears the old recording's lineStarts/lineEnds when the new one has no timing", async () => {
    await createAndWait();

    mockLibrarySave.mockResolvedValueOnce(undefined);
    await session.save();

    // Library record already has measured timing from a previous recording
    mockLibraryGet.mockResolvedValueOnce({ ...baseM, lineStarts: STARTS, lineEnds: ENDS });
    mockLibrarySave.mockResolvedValueOnce(undefined);

    // Re-record without timing: the old offsets belong to the old audio
    await session.updateMade(new ArrayBuffer(256), "audio/mpeg", DEFAULT_VOICE_ID, LINES);

    const saveArgs = mockLibrarySave.mock.calls;
    const updateCall = saveArgs[saveArgs.length - 1];
    const [saved] = updateCall as [Manifestation];
    expect(saved.lineStarts).toBeUndefined();
    expect(saved.lineEnds).toBeUndefined();
  });

  it("undo to a recording without timing clears the discarded re-record's timing", async () => {
    await createAndWait({ starts: STARTS, lineEnds: ENDS });

    mockLibrarySave.mockResolvedValueOnce(undefined);
    await session.save();

    // Re-record with new timing
    mockLibraryGet.mockResolvedValueOnce({ ...baseM, lineStarts: STARTS, lineEnds: ENDS });
    mockLibrarySave.mockResolvedValueOnce(undefined);
    await session.updateMade(new ArrayBuffer(256), "audio/mpeg", DEFAULT_VOICE_ID, LINES, [0, 0.4], [0.38, 0.9]);

    // Undo: the original recording had no measured timing
    mockLibraryGet.mockResolvedValueOnce({ ...baseM, lineStarts: [0, 0.4], lineEnds: [0.38, 0.9] });
    mockLibrarySave.mockResolvedValueOnce(undefined);
    await session.updateMade(new ArrayBuffer(256), "audio/mpeg", DEFAULT_VOICE_ID, LINES, undefined, undefined);

    const saveArgs = mockLibrarySave.mock.calls;
    const updateCall = saveArgs[saveArgs.length - 1];
    const [saved] = updateCall as [Manifestation];
    expect(saved.lineStarts).toBeUndefined();
    expect(saved.lineEnds).toBeUndefined();
  });
});

// ── 3: Undo re-record restores measured timing from previous recording ────────

describe("AT-811: undo re-record restores audioStarts / audioEnds from prevMade", () => {
  it("after undo, state.made.recording carries the previous recording's timing", async () => {
    // The original recording has timing from the server
    await createAndWait({ starts: [0, 0.5], lineEnds: [0.48, 0.95] });

    const origState = session.getCreateState();
    const prevRec = origState.made?.recording;
    expect(prevRec?.audioStarts).toEqual([0, 0.5]);
    expect(prevRec?.audioEnds).toEqual([0.48, 0.95]);

    await session.save();
    mockLibraryGet.mockResolvedValue({ ...baseM });

    // Re-record replaces timing
    await session.updateMade(new ArrayBuffer(256), "audio/mpeg", DEFAULT_VOICE_ID, LINES, [0, 0.4], [0.38, 0.9]);
    expect(session.getCreateState().made?.recording?.audioStarts).toEqual([0, 0.4]);

    // Undo: recording.tsx calls updateMade(r.audio, r.mime, r.voiceId, prevMade.lines, r.audioStarts, r.audioEnds)
    // Simulate that call directly with the original recording's timing
    await session.updateMade(
      prevRec!.audio, prevRec!.mime, prevRec!.voiceId, LINES,
      prevRec!.audioStarts, prevRec!.audioEnds,
    );

    const restored = session.getCreateState().made?.recording;
    expect(restored?.audioStarts).toEqual([0, 0.5]);
    expect(restored?.audioEnds).toEqual([0.48, 0.95]);
    const [saved] = mockLibrarySave.mock.calls.at(-1) as [Manifestation];
    expect(saved.lineStarts).toEqual([0, 0.5]);
    expect(saved.lineEnds).toEqual([0.48, 0.95]);
  });
});
