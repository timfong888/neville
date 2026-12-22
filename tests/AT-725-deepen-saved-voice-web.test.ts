/**
 * AT-725: the web DeepenPanel saves a dedicated-voice Deepen under the voice the server used.
 * https://github.com/timfong888/neville/issues/725
 *
 * The dedicated adult voice is picker-hidden (`enabled: false` in config/voices.json), so
 * resolveVoice swaps it for the default. The panel must save the id and name from X-Voice-Id,
 * through the all-voices metadata lookup. The real lib/voices is used here. Fails on the head
 * before the fix (saved as the default voice).
 */
// @ts-expect-error — global flag for react-test-renderer
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import React from "react";
import { act, create } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Manifestation, StoredAudio } from "@/lib/library/model";
import type { LibraryStore } from "@/lib/library/store";
import { ALL_VOICES, DEFAULT_VOICE_ID } from "@/lib/voices";
import { DeepenPanel } from "@/app/components/DeepenPanel";

const DEDICATED_ID = "orpheus-tara";
const dedicated = ALL_VOICES.find((v) => v.id === DEDICATED_ID);

const M: Manifestation = {
  id: "m1", title: "A calm evening", want: "a calm evening", firstName: "Sam",
  lines: ["You rise with the morning."], voiceId: "heygen-bram", voiceName: "Bram",
  hasAudio: true, createdAt: 1000, updatedAt: 1000,
};

function audioReply(voiceId: string, extra: Record<string, string> = {}): Response {
  return new Response(new Uint8Array(1024), {
    headers: {
      "content-type": "audio/wav",
      "X-Script-Lines-B64": Buffer.from(JSON.stringify(["You breathe out.", "The evening is quiet."]), "utf8").toString("base64"),
      "X-Script-Title": "Quiet evening",
      "X-Voice-Id": voiceId,
      "X-Requested-Voice-Id": "heygen-bram",
      ...extra,
    },
  });
}

function fakeStore() {
  const save = vi.fn<(m: Manifestation, audio?: Blob | StoredAudio | null) => Promise<void>>().mockResolvedValue(undefined);
  const store = { kind: "device", saveManifestation: save } as unknown as LibraryStore;
  return { store, save };
}

const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>();
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (root: ReturnType<typeof create>, text: string) =>
  root.root.findAll((n) => n.type === "button" && n.children.join("") === text)[0];

async function deepen(store: LibraryStore) {
  let root!: ReturnType<typeof create>;
  act(() => { root = create(React.createElement(DeepenPanel, { m: M, store, onDone: vi.fn() })); });
  await act(async () => { button(root, "Deepen this recording").props.onClick(); });
  await act(async () => { button(root, "Create").props.onClick(); });
  await flush();
}

beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); });
afterEach(() => vi.unstubAllGlobals());

describe("AT-725: web Deepen save keeps the dedicated voice the server used (fails on previous head)", () => {
  it("the fixture is the picker-hidden dedicated voice, not the default", () => {
    expect(dedicated).toBeTruthy();
    expect(dedicated?.enabled).toBe(false);
    expect(DEDICATED_ID).not.toBe(DEFAULT_VOICE_ID);
  });

  it("saves voiceId equal to X-Voice-Id and the matching name", async () => {
    fetchMock.mockResolvedValueOnce(audioReply(DEDICATED_ID, { "X-Voice-Route": "adult", "X-Adult": "1" }));
    const { store, save } = fakeStore();
    await deepen(store);
    expect(save).toHaveBeenCalledTimes(1);
    const [variation] = save.mock.calls[0];
    expect(variation.voiceId).toBe(DEDICATED_ID);
    expect(variation.voiceName).toBe(dedicated?.name);
  });

  it("an ordinary voice is still saved under its own id (regression guard)", async () => {
    fetchMock.mockResolvedValueOnce(audioReply("heygen-bram"));
    const { store, save } = fakeStore();
    await deepen(store);
    const [variation] = save.mock.calls[0];
    expect(variation.voiceId).toBe("heygen-bram");
  });
});
