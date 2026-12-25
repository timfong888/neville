// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const library = vi.hoisted(() => ({
  item: null as unknown,
  update: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => createElement("a", { href }, children) }));
vi.mock("@/app/components/Onboarding", () => ({ default: () => null }));
vi.mock("@/app/components/NevilleQuotesFade", () => ({ NevilleQuotesFade: () => null }));
vi.mock("@/app/components/WaitingPhrasesWeb", () => ({ WaitingPhrasesWeb: () => null }));
vi.mock("@/lib/musicBed", () => ({ MusicBed: class {}, prefetchMusic: () => {}, speechOf: () => [] }));
vi.mock("@/lib/library/useLibrary", () => ({ resolveStore: async () => ({
  saveManifestation: async (item: unknown) => { library.item = item; },
  load: async () => ({ manifestations: [library.item] }),
  renameManifestation: library.update,
}) }));

import DemoPage from "@/app/page";

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  localStorage.clear();
  library.item = null;
  library.update.mockReset();
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === "/api/voices") return Response.json({ voices: [] });
    return new Response(new Uint8Array([0]), {
      headers: { "Content-Type": "audio/wav", "X-Script": btoa(JSON.stringify(["You are calm."])) },
    });
  }));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function button(text: string) {
  const found = [...container.querySelectorAll("button")].find((element) => element.textContent?.trim() === text);
  if (!found) throw new Error(`Missing button: ${text}`);
  return found;
}

it("blocks a new script during an unsaved re-record and lets the listener save the delivered take", async () => {
  const pending = Promise.withResolvers<Response>();
  const manifest = vi.fn(() => new Response(new Uint8Array([0]), {
    headers: { "Content-Type": "audio/wav", "X-Script": btoa(JSON.stringify(["You are calm."])) },
  }));
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === "/api/voices") return Response.json({ voices: [] });
    if (url === "/api/rerecord") return pending.promise;
    if (url === "/api/manifest") return manifest();
    return new Response(new Uint8Array([1]));
  }));
  const input = (el: HTMLTextAreaElement, value: string) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await act(async () => { root.render(createElement(DemoPage)); });
  await act(async () => { input(container.querySelector<HTMLTextAreaElement>("#want")!, "I am calm"); });
  await act(async () => { button("Create my manifestation").click(); });
  await act(async () => { input(container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Script"]')!, "You are steady."); });
  await act(async () => { button("Re-record with my edits").click(); });
  expect(button("Write a new script").disabled).toBe(true);
  await act(async () => { button("Write a new script").click(); });
  expect(manifest).toHaveBeenCalledOnce();
  await act(async () => { pending.resolve(new Response(new Uint8Array([1]), { headers: { "Content-Type": "audio/wav" } })); });
  expect(button("Write a new script").disabled).toBe(false);
  await act(async () => { button("Save").click(); });
  expect(library.item).toMatchObject({ lines: ["You are steady."] });
});

it("does not apply a saved recording's delayed rename to a new generation", async () => {
  const pendingRename = Promise.withResolvers<void>();
  library.update.mockReturnValue(pendingRename.promise);
  await act(async () => { root.render(createElement(DemoPage)); });
  const wish = container.querySelector<HTMLTextAreaElement>("#want")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(wish, "I am calm");
    wish.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { button("Create my manifestation").click(); });
  await act(async () => { button("Save").click(); });
  await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="Edit title"]')!.click(); });
  const input = container.querySelector<HTMLInputElement>('input[aria-label="Edit title"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Old renamed title");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { input.blur(); });
  expect(library.update).toHaveBeenCalledOnce();

  await act(async () => { button("Write a new script").click(); });
  const title = container.querySelector('button[aria-label="Edit title"]')!;
  const newTitle = title.textContent;
  expect(newTitle).not.toContain("Old renamed title");
  await act(async () => { pendingRename.resolve(); });
  expect(container.querySelector('button[aria-label="Edit title"]')?.textContent).toBe(newTitle);
  expect(container.querySelector<HTMLButtonElement>('button[aria-label="Edit title"]')?.disabled).toBe(false);
});
