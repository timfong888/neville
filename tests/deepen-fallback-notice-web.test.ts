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
      "X-Script-Lines": JSON.stringify(["Line one.", "Line two."]),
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

function makeSessionStorageMock() {
  const store: Record<string, string> = {};
  return {
    store,
    mock: {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => { store[k] = v; },
      removeItem: (k: string) => { delete store[k]; },
    },
  };
}

/** Run deepen with a sessionStorage mock; returns the mock so callers can read state. */
async function deepen(libStore: LibraryStore, sessionMock: ReturnType<typeof makeSessionStorageMock>["mock"]) {
  vi.stubGlobal("sessionStorage", sessionMock);
  let root!: ReturnType<typeof create>;
  act(() => { root = create(React.createElement(DeepenPanel, { m: M, store: libStore, onDone: vi.fn() })); });
  await act(async () => { button(root, "Deepen this recording").props.onClick(); });
  await act(async () => { button(root, "Create").props.onClick(); });
  await flush();
}

/** Mount a DeepenPanel for a recording id that sessionStorage flags as a fallback. */
function mountDestination(libStore: LibraryStore, id: string): ReturnType<typeof create> {
  const destM: Manifestation = { ...M, id };
  let root!: ReturnType<typeof create>;
  act(() => { root = create(React.createElement(DeepenPanel, { m: destM, store: libStore, onDone: vi.fn() })); });
  return root;
}

beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); });
afterEach(() => vi.unstubAllGlobals());

describe("web Deepen fallback notice", () => {
  it("stores the fallback flag in sessionStorage and shows the notice on the destination panel", async () => {
    fetchMock.mockResolvedValueOnce(audioReply("fallback"));
    const { store } = fakeStore();
    const { store: ssStore, mock: ssMock } = makeSessionStorageMock();

    await deepen(store, ssMock);

    const variationId = ssStore["neville_deepen_fallback"];
    expect(variationId).toBeTruthy();

    // Mount the destination panel (the new variation's page after navigation).
    const destRoot = mountDestination(store, variationId);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });

    const notices = findByTestId(destRoot, "fallback-notice");
    expect(notices.length).toBe(1);
    const allText = JSON.stringify(destRoot.toJSON());
    expect(allText).toContain("writer was unavailable");
  });

  it("does not set the sessionStorage flag when X-Script-Source is 'model'", async () => {
    fetchMock.mockResolvedValueOnce(audioReply("model"));
    const { store } = fakeStore();
    const { store: ssStore, mock: ssMock } = makeSessionStorageMock();

    await deepen(store, ssMock);

    expect(ssStore["neville_deepen_fallback"]).toBeUndefined();
  });
});

describe("PR 814: what web Deepen sends", () => {
  async function create_(m: Manifestation) {
    let root!: ReturnType<typeof create>;
    act(() => { root = create(React.createElement(DeepenPanel, { m, store: fakeStore().store, onDone: vi.fn() })); });
    await act(async () => { button(root, "Deepen this recording").props.onClick(); });
    await act(async () => { button(root, "Create").props.onClick(); });
    await flush();
    return root;
  }

  it("makes no request for a script over the limit, and says so", async () => {
    const root = await create_({ ...M, lines: ["W".repeat(17_000)] });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(JSON.stringify(root.toJSON())).toContain("too long to Deepen");
  });

  it("does not mark the original wish as a script when there are no lines", async () => {
    vi.stubGlobal("sessionStorage", makeSessionStorageMock().mock);
    fetchMock.mockResolvedValueOnce(audioReply("model"));
    await create_({ ...M, lines: [] });
    const sent = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as { want: string; isScript: boolean };
    expect(sent).toMatchObject({ want: "a calm evening", isScript: false });
  });
});
