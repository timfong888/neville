/**
 * Web DeepenPanel shows a fallback notice when the server responds with
 * X-Script-Source: fallback, and hides it when the source is model.
 * Matches native wording: "Script adjusted — We used your current script
 * because the writer was unavailable."
 */
// @ts-expect-error — global flag for react-test-renderer
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import React from "react";
import { act, create } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Manifestation, StoredAudio } from "@/lib/library/model";
import type { LibraryStore } from "@/lib/library/store";
import { DeepenPanel } from "@/app/components/DeepenPanel";

const M: Manifestation = {
  id: "m1", title: "A calm evening", want: "a calm evening", firstName: "Sam",
  lines: ["You rise with the morning."], voiceId: "heygen-bram", voiceName: "Bram",
  hasAudio: true, createdAt: 1000, updatedAt: 1000,
};

function audioReply(scriptSource: string): Response {
  return new Response(new Uint8Array(1024), {
    headers: {
      "content-type": "audio/wav",
      "X-Script-Lines-B64": Buffer.from(JSON.stringify(["Line one.", "Line two."]), "utf8").toString("base64"),
      "X-Script-Title": "Evening script",
      "X-Script-Source": scriptSource,
      "X-Voice-Id": "heygen-bram",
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
const findByTestId = (root: ReturnType<typeof create>, id: string) =>
  root.root.findAll((n) => n.props["data-testid"] === id);

async function deepen(store: LibraryStore) {
  let root!: ReturnType<typeof create>;
  act(() => { root = create(React.createElement(DeepenPanel, { m: M, store, onDone: vi.fn() })); });
  await act(async () => { button(root, "Deepen this recording").props.onClick(); });
  await act(async () => { button(root, "Create").props.onClick(); });
  await flush();
  return root;
}

beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); });
afterEach(() => vi.unstubAllGlobals());

describe("web Deepen fallback notice", () => {
  it("shows the fallback notice when X-Script-Source is 'fallback'", async () => {
    fetchMock.mockResolvedValueOnce(audioReply("fallback"));
    const { store } = fakeStore();
    const root = await deepen(store);
    const notices = findByTestId(root, "fallback-notice");
    expect(notices.length).toBe(1);
    const allText = JSON.stringify(root.toJSON());
    expect(allText).toContain("writer was unavailable");
  });

  it("does not show the fallback notice when X-Script-Source is 'model'", async () => {
    fetchMock.mockResolvedValueOnce(audioReply("model"));
    const { store } = fakeStore();
    const root = await deepen(store);
    const notices = findByTestId(root, "fallback-notice");
    expect(notices.length).toBe(0);
  });
});
