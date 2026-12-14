/**
 * AT-725: a Deepen spoken by the dedicated adult voice is saved under that voice.
 * https://github.com/timfong888/neville/issues/725
 *
 * The dedicated adult voice is picker-hidden (`enabled: false` in config/voices.json), so
 * resolveVoice, which only knows enabled voices, swaps it for the default. The native session
 * must save the id and name the server returned, through the all-voices metadata lookup.
 * The real lib/voices is used here. Fails on the head before the fix (saved as the default voice).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ALL_VOICES, DEFAULT_VOICE_ID } from "@/lib/voices";
import { library } from "@/native/src/seams/library";

const apiDeepen = vi.fn();
vi.mock("@/native/src/api", () => ({
  api: { deepen: (...args: unknown[]) => apiDeepen(...args) },
}));

vi.mock("@/native/src/seams/library", () => ({
  library: { save: vi.fn().mockResolvedValue(undefined), get: vi.fn().mockResolvedValue(null) },
}));

const { fakeStore } = vi.hoisted(() => {
  const items = new Map<string, { variation: { id: string }; bytes: Uint8Array; mime: string }>();
  return {
    fakeStore: {
      put: vi.fn(async (it: { variation: { id: string }; bytes: Uint8Array; mime: string }) => { items.set(it.variation.id, it); }),
      list: vi.fn(async () => [...items.values()]),
      remove: vi.fn(async (id: string) => { items.delete(id); }),
    },
  };
});
vi.mock("@/native/src/seams/pendingStore", () => ({ pendingStore: fakeStore }));

vi.mock("@/lib/api/client", () => ({
  ApiError: class ApiError extends Error {
    data: Record<string, unknown>;
    constructor(msg: string, data: Record<string, unknown> = {}) { super(msg); this.name = "ApiError"; this.data = data; }
  },
}));

const DEDICATED_ID = "orpheus-tara";
const dedicated = ALL_VOICES.find((v) => v.id === DEDICATED_ID);

const PARAMS = { parentId: "m1", want: "a calm evening", focus: "I am at peace", name: "Sam", voiceId: "heygen-bram", durationMinutes: 3 as const };

function flushPromises(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
  apiDeepen.mockReset();
  vi.mocked(library.save).mockReset();
  vi.mocked(library.save).mockResolvedValue(undefined);
  vi.mocked(library.get).mockImplementation(async (id: string) =>
    (vi.mocked(library.save).mock.calls.some(([m]) => (m as { id: string }).id === id) ? { id, hasAudio: true } : null) as never);
  vi.resetModules();
});

afterEach(() => vi.restoreAllMocks());

describe("AT-725: native Deepen save keeps the dedicated voice the server used (fails on previous head)", () => {
  it("the fixture is the picker-hidden dedicated voice, not the default", () => {
    expect(dedicated).toBeTruthy();
    expect(dedicated?.enabled).toBe(false);
    expect(DEDICATED_ID).not.toBe(DEFAULT_VOICE_ID);
  });

  it("saves voiceId equal to the returned id and the matching name", async () => {
    apiDeepen.mockResolvedValue({
      id: "rec-1", title: "Evening", lines: ["You breathe out."], voiceId: DEDICATED_ID, requestedVoiceId: PARAMS.voiceId,
      voiceRoute: "adult", focus: PARAMS.focus, durationMinutes: 3, audio: new ArrayBuffer(8), mime: "audio/wav",
    });
    const { startDeepen } = await import("@/native/src/create/deepenSession");
    startDeepen(PARAMS);
    for (let i = 0; i < 5; i++) await flushPromises();
    expect(library.save).toHaveBeenCalledTimes(1);
    const [variation] = vi.mocked(library.save).mock.calls[0] as [{ voiceId: string; voiceName: string }];
    expect(variation.voiceId).toBe(DEDICATED_ID);
    expect(variation.voiceName).toBe(dedicated?.name);
  });

  it("an ordinary voice is still saved under its own id (regression guard)", async () => {
    apiDeepen.mockResolvedValue({
      id: "rec-2", title: "Evening", lines: ["You breathe out."], voiceId: "heygen-bram", focus: PARAMS.focus, durationMinutes: 3,
      audio: new ArrayBuffer(8), mime: "audio/wav",
    });
    const { startDeepen } = await import("@/native/src/create/deepenSession");
    startDeepen(PARAMS);
    for (let i = 0; i < 5; i++) await flushPromises();
    const [variation] = vi.mocked(library.save).mock.calls[0] as [{ voiceId: string }];
    expect(variation.voiceId).toBe("heygen-bram");
  });
});
