// #615: web home page — rerecordEdit sends one request on a double-tap, each attempt gets a fresh id
// @ts-expect-error — global flag for react-test-renderer
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Set up browser globals that page.tsx reads before any module loads.
// In Vitest's node environment these are absent; without them the page throws on render.
(globalThis as unknown as Record<string, unknown>).window = globalThis;
Object.assign(globalThis, { addEventListener: () => undefined, removeEventListener: () => undefined });
(globalThis as unknown as Record<string, unknown>).localStorage = {
  getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {},
};
(globalThis as unknown as Record<string, unknown>).location = {
  search: "", origin: "http://localhost", href: "http://localhost/",
  hostname: "localhost", pathname: "/",
};

import React from "react";
import { act, create } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ children }: { children: unknown }) => children }));
vi.mock("@/app/components/Onboarding", () => ({ default: () => null }));
vi.mock("@/app/components/WaitingPhrasesWeb", () => ({ WaitingPhrasesWeb: () => null }));
vi.mock("@/app/components/NevilleQuotesFade", () => ({ NevilleQuotesFade: () => null }));
vi.mock("@/lib/musicBed", () => ({
  MusicBed: class { start() {} stop() {} resume() {} duckFor() {} holdDuck() {} },
  prefetchMusic: vi.fn(),
  speechOf: vi.fn(async () => []),
}));
vi.mock("@/lib/library/useLibrary", () => ({
  resolveStore: vi.fn(() => Promise.reject(new Error("no store"))),
}));

import DemoPage from "@/app/page";
import * as repetition from "@/lib/repetitionClient";
import * as delivery from "@/lib/deliveryStore";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("#887: a voice-only retry after Repetition keeps the script baseline and chosen tone", async () => {
  vi.spyOn(delivery, "readToneChoice").mockReturnValue("soft");
  URL.createObjectURL = vi.fn(() => "blob:test");
  URL.revokeObjectURL = vi.fn();
  const lines = ["I am calm."];
  vi.spyOn(repetition, "composeSession").mockResolvedValue({
    lines: [...lines, "Calm again."], url: "blob:loop", saveUrl: "blob:script",
    starts: [0, 0.5], repeats: 1, speech: [],
  });
  const requests: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/voices") return Response.json({ voices: [{ id: "gemini-charon", name: "Charon", generate: true }] });
    if (url === "/api/manifest") return new Response(new Uint8Array([1]), { headers: {
      "X-Script": btoa(JSON.stringify(lines)), "X-Voice-Id": "orpheus-leah",
      "X-Refrain": btoa("Calm again."), "X-Line-Starts": "[0,0.5]",
    } });
    if (url === "/api/rerecord") {
      requests.push(JSON.parse(String(init?.body)));
      return Response.json({ code: "voice_failed" }, { status: 502 });
    }
    return new Response(new Uint8Array([1]));
  }));
  let root!: ReturnType<typeof create>;
  await act(async () => { root = create(React.createElement(DemoPage)); });
  try {
    await act(async () => { root.root.findByProps({ id: "want" }).props.onChange({ target: { value: "I am calm" } }); });
    const button = (text: string) => root.root.findAll((n) => n.type === "button" && n.children.some((child) => typeof child === "string" && child.includes(text)))[0];
    await act(async () => { button("Create my manifestation").props.onClick(); });
    expect(repetition.composeSession).toHaveBeenCalledOnce();
    expect(root.root.findByProps({ "aria-label": "Script" }).props.value).toBe(lines.join("\n"));
    await act(async () => { button("Charon").props.onClick(); });
    await act(async () => { button("Re-record").props.onClick(); });
    expect(requests).toEqual([expect.objectContaining({
      lines, originalLines: lines, originalVoiceId: "orpheus-leah",
      voiceId: "gemini-charon", hasUnrecordedEdit: false, tone: "soft",
    })]);
  } finally {
    await act(async () => { root.unmount(); });
  }
});

it("#615: home page rerecordEdit — a double-tap sends one request; the next tap uses a fresh attempt id", async () => {
  URL.createObjectURL = vi.fn(() => "blob:test");
  URL.revokeObjectURL = vi.fn();

  const rrIds: (string | undefined)[] = [];
  let rrReject!: (e: Error) => void;

  const X_SCRIPT = btoa(JSON.stringify(["I am calm."]));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/voices") return new Response(JSON.stringify({ voices: [] }), { status: 200 });
    if (url === "/api/manifest") {
      return new Response(new Uint8Array([1, 2, 3]).buffer, {
        status: 200,
        headers: { "X-Script": X_SCRIPT, "X-Voice-Id": "orpheus-leah" },
      });
    }
    if (url === "/api/rerecord") {
      rrIds.push((init?.headers as Record<string, string>)?.["X-Attempt-Id"]);
      return new Promise<Response>((_, reject) => { rrReject = reject; });
    }
    // made.url fetch (speechOf)
    return new Response(new Uint8Array([1]).buffer, { status: 200 });
  }));

  let root!: ReturnType<typeof create>;
  await act(async () => { root = create(React.createElement(DemoPage)); });

  // Fill in the want field
  const wantBox = root.root.findAll((n) => n.props.id === "want" && n.type === "textarea")[0];
  await act(async () => { wantBox.props.onChange({ target: { value: "I am calm" } }); });

  // Click Create — triggers generate() → fetch manifest → setStage("player")
  const createBtn = root.root.findAll(
    (n) => n.type === "button" &&
      n.children.length > 0 &&
      typeof n.children[0] === "string" &&
      (n.children[0] as string).includes("Create my manifestation"),
  )[0];
  await act(async () => { createBtn.props.onClick(); });
  // Flush async: manifest fetch → blob → state updates
  await act(async () => {});
  await act(async () => {});

  // Now in player stage — change edit script to trigger re-record eligibility
  const scriptBox = root.root.findAll(
    (n) => n.props["aria-label"] === "Script" && n.type === "textarea",
  )[0];
  expect(scriptBox).toBeDefined();
  await act(async () => { scriptBox.props.onChange({ target: { value: "I am confident." } }); });

  // Helper: find the re-record button (re-found on each call, reflects current tree)
  const rrBtn = () => root.root.findAll(
    (n) => n.type === "button" &&
      n.children.length > 0 &&
      typeof n.children[0] === "string" &&
      /re-record/i.test(n.children[0] as string),
  )[0];
  expect(rrBtn()).toBeDefined();

  // Double-tap — rrLock.current stops the second call before any re-render
  await act(async () => {
    rrBtn().props.onClick();
    rrBtn().props.onClick();
  });
  expect(rrIds).toHaveLength(1);
  expect(rrIds[0]).toMatch(/^[0-9a-f-]{36}$/);

  // After the first fails, the lock releases and the next tap gets a new id
  await act(async () => { rrReject(new Error("network")); });
  await act(async () => { rrBtn().props.onClick(); });
  expect(rrIds).toHaveLength(2);
  expect(rrIds[1]).not.toBe(rrIds[0]);
});
