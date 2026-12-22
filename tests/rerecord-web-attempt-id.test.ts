// #615: every web and native caller of /api/rerecord mints an attempt id per tap, and a
// double-tap sends one request. https://github.com/timfong888/neville/issues/615
// @ts-expect-error — global flag for react-test-renderer
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import { readFileSync } from "node:fs";
import React from "react";
import { act, create } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

const M = {
  id: "m1", title: "Calm", want: "calm", firstName: "Al", lines: ["You are calm."],
  voiceId: "v1", voiceName: "Voice 1", hasAudio: false, createdAt: 1, updatedAt: 1,
};
const LIB = { manifestations: [M], playlists: [] };
const STORE = { updateManifestation: vi.fn(async () => undefined) };

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "m1" }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/link", () => ({ default: () => null }));
vi.mock("@/lib/library/useLibrary", () => ({ useLibrary: () => ({ lib: LIB, ready: true, store: STORE, error: null, reload: vi.fn() }) }));
vi.mock("@/app/components/PlaylistPlayer", () => ({ default: () => null }));
vi.mock("@/app/components/SharePanel", () => ({ default: () => null }));
vi.mock("@/app/components/LibraryError", () => ({ default: () => null }));
vi.mock("@/app/components/DeepenPanel", () => ({ DeepenPanel: () => null }));

import ManifestationPage from "@/app/library/[id]/page";

afterEach(() => vi.unstubAllGlobals());

describe("#615: web library Record button", () => {
  it("a double-tap sends one request; the next tap sends a new attempt id", async () => {
    const ids: (string | undefined)[] = [];
    let answer!: () => void;
    vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => {
      ids.push((init.headers as Record<string, string>)["X-Attempt-Id"]);
      return new Promise<Response>((r) => {
        answer = () => r(new Response(JSON.stringify({ error: "no" }), { status: 502 }));
      });
    }));
    let root!: ReturnType<typeof create>;
    await act(async () => { root = create(React.createElement(ManifestationPage)); });
    const record = () =>
      root.root.findAll((n) => n.type === "button" && /record/i.test(n.children.join("")))[0];

    await act(async () => {
      const onClick = record().props.onClick;
      onClick();
      onClick();
    });
    expect(ids).toHaveLength(1);
    expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);

    await act(async () => { answer(); });
    await act(async () => { record().props.onClick(); });
    expect(ids).toHaveLength(2);
    expect(ids[1]).not.toBe(ids[0]);
  });
});

// The home page and the native Recording screen cannot reach their re-record buttons without
// running the whole create flow, so their wiring is checked in the source.
describe("#615: the other callers", () => {
  const read = (p: string) => readFileSync(p, "utf8");

  it("web home re-record sends a new attempt id and locks against a second tap", () => {
    const src = read("app/page.tsx");
    const fn = src.slice(src.indexOf("const rerecordEdit"), src.indexOf("const undoRerecord"));
    expect(fn).toContain('"X-Attempt-Id": newAttemptId()');
    expect(fn).toContain("if (rrLock.current) return;");
    expect(fn).toContain("rrLock.current = false;");
  });

  it("native Recording screen locks against a second tap", () => {
    const src = read("native/app/(tabs)/create/recording.tsx");
    const fn = src.slice(src.indexOf("const rerecord = async"), src.indexOf("const undoNativeRerecord"));
    expect(fn).toContain("if (rrLock.current) return;");
    expect(fn).toContain("rrLock.current = false;");
  });
});
