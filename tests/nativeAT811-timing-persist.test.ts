/**
 * AT-811: Persistence of measured audio timing on re-record (SAT-811).
 *
 * Covers the two flows the prior acceptance tests did not reach:
 *   1. updateMade with timing data stores audioStarts/audioEnds in state.made
 *   2. save() after a re-record writes the new audio's lineStarts/lineEnds, or none
 */

import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import { DEFAULT_VOICE_ID } from "@/lib/voices";
import type { Manifestation } from "@/lib/library/model";

// ── All vi.mock calls must precede imports ────────────────────────────────────

const mockLibrarySave = vi.fn().mockResolvedValue(undefined);
// Holds, with its audio, whatever save() was given.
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

// ── 2: save() writes the re-recorded audio's timing ──────────────────────────

describe("AT-811: save() after a re-record persists the new audio's timing", () => {
  it.each([
    ["measured", [0, 0.42], [0.4, 0.88]],
    ["none", undefined, undefined],
  ])("%s", async (_name, starts, ends) => {
    await createAndWait();
    session.updateMade(new ArrayBuffer(256), "audio/mpeg", DEFAULT_VOICE_ID, LINES, starts, ends);
    await session.save();
    const [saved] = mockLibrarySave.mock.calls.at(-1) as [Manifestation];
    expect(saved.lineStarts).toEqual(starts);
    expect(saved.lineEnds).toEqual(ends);
  });
});
