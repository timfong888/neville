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

it.each(["success", "failure"])("locks edits and competing saves through replacement persistence: %s", async outcome => {
  const speech = Promise.withResolvers<Response>();
  const persisted = Promise.withResolvers<void>();
  update.mockImplementation(() => persisted.promise);
  vi.stubGlobal("fetch", vi.fn((url: string) => url === "/api/voices" ? Promise.resolve(voices()) : speech.promise));
  await edit();
  await act(async () => { button("Save and re-record").click(); });
  const expectLocked = () => {
    expect(el.querySelector<HTMLInputElement>("#title")!.disabled).toBe(true);
    expect(el.querySelector<HTMLTextAreaElement>("#script")!.disabled).toBe(true);
    for (const name of ["Save and re-record", "Save without recording", "Cancel"]) expect(button(name).disabled).toBe(true);
  };
  expectLocked();
  expect(update).not.toHaveBeenCalled();
  await act(async () => { speech.resolve(new Response("audio", { headers: { "X-Voice-Id": "orpheus-tara" } })); });
  // A 200 has charged the credit, but the storage upload is still pending.
  expectLocked();
  await act(async () => { button("Save without recording").click(); button("Cancel").click(); });
  expect(update).toHaveBeenCalledTimes(1);
  expect(update.mock.calls[0][1]).toBeInstanceOf(Blob);
  await act(async () => {
    if (outcome === "success") persisted.resolve();
    else persisted.reject(new Error("Storage unavailable"));
  });
  if (outcome === "success") expect(el.querySelector("#script")).toBeNull();
  else {
    const draft = el.querySelector<HTMLTextAreaElement>("#script")!;
    expect(draft.value).toBe("New words");
    expect(draft.disabled).toBe(true);
    expect(button("Save and re-record").disabled).toBe(true);
    const paidAudio = update.mock.calls[0][1];
    update.mockResolvedValueOnce(undefined);
    await act(async () => { button("Retry saving — no new credit").click(); });
    expect(update).toHaveBeenCalledTimes(2);
    expect(update.mock.calls[1][1]).toBe(paidAudio);
    expect(vi.mocked(fetch).mock.calls.filter(call => call[0] === "/api/rerecord")).toHaveLength(1);
    expect(el.querySelector("#script")).toBeNull();
  }
});

it("defers existing device-only replacement before charging or changing storage", async () => {
  storeKind.value = "device";
  const fetcher = vi.fn(async () => voices());
  vi.stubGlobal("fetch", fetcher);
  await act(async () => { root.render(createElement(Page)); });
  expect(button("Play original recording")).toBeTruthy();
  expect(button("Re-record").disabled).toBe(true);
  expect(el.textContent).toContain("create a new recording instead of replacing its audio");
  await edit();
  expect(button("Save and re-record").disabled).toBe(true);
  await act(async () => { button("Save and re-record").click(); });
  expect(fetcher.mock.calls).toHaveLength(1); // metadata only; no paid request
  expect(update).not.toHaveBeenCalled();
  // Explicitly saving without recording remains a separate, disclosed action.
  expect(button("Save without recording").disabled).toBe(false);
  await act(async () => { button("Save without recording").click(); });
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ lines: ["New words"] }), null);
});
it("still records a device-only script that has no existing audio to replace", async () => {
  storeKind.value = "device";
  recording.hasAudio = false;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url === "/api/voices" ? voices() : new Response("audio", { headers: { "X-Voice-Id": "orpheus-tara" } })));
  await edit();
  expect(button("Save and re-record").disabled).toBe(false);
  await act(async () => { button("Save and re-record").click(); });
  expect(update).toHaveBeenCalledTimes(1);
  expect(update.mock.calls[0][1]).toBeInstanceOf(Blob);
});

it("keeps a marked voice fixed and blocks replacement after eligibility is lost", async () => {
  const savedVoice = recording.voiceId;
  recording.voiceId = "orpheus-tara";
  const fetcher = vi.fn(async () => Response.json({ voices: [] }));
  vi.stubGlobal("fetch", fetcher);
  try {
    await edit();
    expect(el.textContent).toContain("New recording voice: Tara");
    expect(button("Save and re-record").disabled).toBe(true);
    await act(async () => { button("Save and re-record").click(); });
    expect(update).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledTimes(1);
  } finally { recording.voiceId = savedVoice; }
});
