// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
const { update, recording } = vi.hoisted(() => ({
  update: vi.fn(),
  recording: { id: "r", title: "Calm", want: "calm", firstName: "", lines: ["Old words"], voiceId: "gemini-charon", voiceName: "Charon", hasAudio: true, createdAt: 1, updatedAt: 1 },
}));
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "r" }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/lib/library/useLibrary", () => ({ useLibrary: () => ({ lib: { manifestations: [recording], playlists: [] }, ready: true, store: { updateManifestation: update } }) }));
vi.mock("@/app/components/PlaylistPlayer", () => ({ default: () => createElement("button", null, "Play original recording") }));
vi.mock("@/app/components/SharePanel", () => ({ default: () => null }));
vi.mock("@/app/components/DeepenPanel", () => ({ DeepenPanel: () => null }));
import Page from "@/app/library/[id]/page";
let root: Root;
let el: HTMLDivElement;
const voices = () => Response.json({ voices: [], voiceRoute: "adult", fixedVoice: { id: "orpheus-tara", name: "Tara" } });
const button = (text: string) => [...el.querySelectorAll("button")].find(b => b.textContent === text)!;
async function edit() {
  await act(async () => { root.render(createElement(Page)); });
  await act(async () => { button("Edit title and script").click(); });
  const input = el.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "New words");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
beforeEach(() => { update.mockReset(); el = document.createElement("div"); document.body.append(el); root = createRoot(el); });
afterEach(() => { act(() => root.unmount()); el.remove(); vi.unstubAllGlobals(); });
it("waits for voice disclosure and confirms the same voice sent for replacement", async () => {
  const pending = Promise.withResolvers<Response>();
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/voices") return pending.promise;
    expect(JSON.parse(init!.body as string).voiceId).toBe("orpheus-tara");
    return new Response("audio", { headers: { "X-Voice-Id": "orpheus-tara" } });
  });
  vi.stubGlobal("fetch", fetcher);
  await edit();
  expect(button("Save and re-record").disabled).toBe(true);
  await act(async () => { pending.resolve(voices()); });
  expect(el.textContent).toContain("in the voice of Tara");
  await act(async () => { button("Save and re-record").click(); });
  expect(update).toHaveBeenCalledTimes(1);
  expect(update.mock.calls[0][0]).toMatchObject({ lines: ["New words"], voiceId: "orpheus-tara" });
  expect(update.mock.calls[0][1]).toBeInstanceOf(Blob);
});
it.each([402, 422, 503])("keeps the original words and audio on replacement failure %s", async status => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url === "/api/voices" ? voices() : Response.json({ error: "Unavailable", creditReturned: true }, { status })));
  await edit();
  await act(async () => { button("Save and re-record").click(); });
  expect(update).not.toHaveBeenCalled();
  expect(el.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("New words");
  expect(recording).toMatchObject({ lines: ["Old words"], hasAudio: true });
});
it("keeps paid actions disabled when voice lookup fails and permits retry", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({}, { status: 503 })).mockResolvedValueOnce(voices()));
  await edit();
  expect(button("Save and re-record").disabled).toBe(true);
  await act(async () => { button("Retry voice lookup").click(); });
  expect(button("Save and re-record").disabled).toBe(false);
});

it("keeps existing playback available during pending and failed voice lookup", async () => {
  const pending = Promise.withResolvers<Response>();
  vi.stubGlobal("fetch", vi.fn(() => pending.promise));
  await act(async () => { root.render(createElement(Page)); });
  expect(button("Play original recording")).toBeTruthy();
  expect(button("Re-record").disabled).toBe(true);
  await act(async () => { pending.resolve(Response.json({}, { status: 503 })); });
  expect(button("Play original recording")).toBeTruthy();
  expect(button("Re-record").disabled).toBe(true);
});
