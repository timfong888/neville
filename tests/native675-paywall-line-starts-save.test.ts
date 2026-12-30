// Regression guard: the paywall create path must copy r.starts to recording.audioStarts
// so that toManifestation() can persist lineStarts on save.
//
// Before the fix, session.ts built Made.recording with only `starts` (not `audioStarts`)
// in the PAYWALL_ENABLED branch. toManifestation() reads recording.audioStarts to populate
// Manifestation.lineStarts, so paywall recordings were always saved without lineStarts and
// fell back to the character-count estimate at playback time.
//
// The fix: native/src/create/session.ts line 178 now spreads audioStarts when r.starts is set,
// matching what makeManifestation() (non-paywall path) has always done.

import { describe, it, expect, vi, beforeAll } from "vitest";
import type { Manifestation } from "@/lib/library/model";

const LINES = ["Short.", "A much longer second line that takes more time.", "Brief end."];
const REAL_STARTS = [0, 0.15, 0.78]; // from X-Line-Starts header — very different from char-count

const { mockLibrarySave } = vi.hoisted(() => ({
  mockLibrarySave: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/native/src/accountStore", () => ({
  currentView: () => ({ account: null, checked: true }),
}));
vi.mock("@/native/src/api", () => ({
  api: {
    manifest: vi.fn().mockResolvedValue({
      audio: new ArrayBuffer(8),
      mime: "audio/mpeg",
      voiceId: "gemini-sulafat",
      lines: LINES,
      starts: REAL_STARTS,
      source: "personal",
      title: "Test Title",
    }),
  },
}));
vi.mock("@/native/src/config", () => ({ PAYWALL_ENABLED: true }));
vi.mock("@/native/src/seams/kv", () => ({
  kv: {
    get: vi.fn().mockResolvedValue(null),
    set: vi.fn().mockResolvedValue(true),
    remove: vi.fn(),
  },
}));
vi.mock("@/native/src/seams/library", () => ({
  library: {
    save: mockLibrarySave,
    // Holds, with its audio, whatever save() was given.
    get: vi.fn(async (id: string) => mockLibrarySave.mock.calls.find(([m]) => m.id === id)?.[0] ?? null),
    subscribe: vi.fn(() => () => {}),
  },
}));
vi.mock("@/native/src/seams/settings", () => ({
  settings: {
    read: vi.fn().mockResolvedValue({
      voiceId: "gemini-sulafat",
      pace: "slow",
      tone: "calm",
      speedStep: "default",
      cadenceStep: "natural",
    }),
    write: vi.fn().mockResolvedValue(true),
    subscribe: vi.fn(() => () => {}),
  },
}));

let create: () => boolean;
let edit: (p: { want?: string }) => void;
let save: () => Promise<string>;
let getCreateState: () => { made: { recording: { audioStarts?: number[] } | null } | null };

beforeAll(async () => {
  ({ create, edit, save, getCreateState } = await import("@/native/src/create/session"));
});

describe("675 paywall path: audioStarts preserved so lineStarts persists on save", () => {
  it("paywall create sets recording.audioStarts from r.starts", async () => {
    edit({ want: "feel calm and at peace" });
    create();
    // Flush the two async hops: settings.read() then api.manifest()
    await new Promise((r) => setTimeout(r, 0));
    const made = getCreateState().made;
    expect(made).not.toBeNull();
    expect(made!.recording).not.toBeNull();
    expect(made!.recording!.audioStarts).toEqual(REAL_STARTS);
  });

  it("save() calls library.save with lineStarts equal to the real offsets", async () => {
    await save();
    expect(mockLibrarySave).toHaveBeenCalled();
    const saved: Manifestation = mockLibrarySave.mock.calls[0][0];
    expect(saved.lineStarts).toEqual(REAL_STARTS);
  });
});
