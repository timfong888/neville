// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
const { update, recording, storeKind } = vi.hoisted(() => ({
  storeKind: { value: "account" as "account" | "device" },
  update: vi.fn(),
  recording: { id: "r", title: "Calm", want: "calm", firstName: "", lines: ["Old words"], voiceId: "gemini-charon", voiceName: "Charon", hasAudio: true, createdAt: 1, updatedAt: 1 },
}));
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "r" }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/lib/library/useLibrary", () => ({ useLibrary: () => ({ lib: { manifestations: [recording], playlists: [] }, ready: true, store: { kind: storeKind.value, updateManifestation: update } }) }));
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
beforeEach(() => { storeKind.value = "account"; recording.hasAudio = true; update.mockReset(); el = document.createElement("div"); document.body.append(el); root = createRoot(el); });
afterEach(() => { act(() => root.unmount()); el.remove(); vi.unstubAllGlobals(); });
it.each(["account", "device"] as const)("defers Library recording before any charge or storage write: %s", async kind => {
  storeKind.value = kind;
  const fetcher = vi.fn(async () => voices());
  vi.stubGlobal("fetch", fetcher);
  await act(async () => { root.render(createElement(Page)); });
  expect(button("Play original recording")).toBeTruthy();
  expect(button("Re-record").disabled).toBe(true);
  expect(el.textContent).toContain("Recording from Library is temporarily unavailable");
  await edit();
  expect(button("Save and re-record").disabled).toBe(true);
  await act(async () => { button("Save and re-record").click(); });
  expect(fetcher).toHaveBeenCalledTimes(1); // voice metadata only
  expect(update).not.toHaveBeenCalled();
  expect(recording).toMatchObject({ lines: ["Old words"], hasAudio: true });
  expect(button("Save without recording").disabled).toBe(false);
  await act(async () => { button("Save without recording").click(); });
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ lines: ["New words"] }), null);
});
it("also defers paid recording of a Library script without audio", async () => {
  recording.hasAudio = false;
  vi.stubGlobal("fetch", vi.fn(async () => voices()));
  await edit();
  expect(button("Save and re-record").disabled).toBe(true);
  await act(async () => { button("Save and re-record").click(); });
  expect(update).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(1);
});
it("keeps playback available during pending and failed voice lookup", async () => {
  const pending = Promise.withResolvers<Response>();
  vi.stubGlobal("fetch", vi.fn(() => pending.promise));
  await act(async () => { root.render(createElement(Page)); });
  expect(button("Play original recording")).toBeTruthy();
  expect(button("Re-record").disabled).toBe(true);
  await act(async () => { pending.resolve(Response.json({}, { status: 503 })); });
  expect(button("Play original recording")).toBeTruthy();
  expect(button("Re-record").disabled).toBe(true);
});
