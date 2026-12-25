// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { DeviceStore } from "@/lib/library/store";

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "recording-1" }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => createElement("a", { href }, children) }));
vi.mock("@/lib/account/useAccount", () => ({ fetchAccount: async () => ({ enabled: false, user: null }) }));
vi.mock("@/app/components/PlaylistPlayer", () => ({ default: () => null }));
vi.mock("@/app/components/SharePanel", () => ({ default: () => null }));
vi.mock("@/app/components/DeepenPanel", () => ({ DeepenPanel: () => null }));

import RecordingPage from "@/app/library/[id]/page";
import LibraryPage from "@/app/library/page";

let root: Root;
let container: HTMLDivElement;
const store = new DeviceStore();

beforeEach(async () => {
  localStorage.clear();
  await store.saveManifestation({ id: "recording-1", title: "I am calm", want: "calm", firstName: "", lines: ["I am calm"], voiceId: "", voiceName: "Device voice", hasAudio: false, createdAt: 1, updatedAt: 1 });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.clear();
});

async function render(page: typeof RecordingPage | typeof LibraryPage) {
  await act(async () => { root.render(createElement(page)); });
}

async function openEditor() {
  const button = container.querySelector<HTMLButtonElement>('button[aria-label="Edit title"]')!;
  await act(async () => { button.click(); });
  return container.querySelector<HTMLInputElement>('input[aria-label="Edit title"]')!;
}

async function change(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("renames a recording directly, rejects empty titles, cancels with Escape, and shows the saved name in the library after relaunch", async () => {
  await render(RecordingPage);
  let input = await openEditor();
  await change(input, "I sleep deeply");
  await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(container.querySelector("h1")?.textContent).toContain("I sleep deeply");

  input = await openEditor();
  await change(input, "   ");
  await act(async () => { input.blur(); });
  expect(container.querySelector("h1")?.textContent).toContain("I sleep deeply");

  input = await openEditor();
  await change(input, "Discarded title");
  await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(container.querySelector("h1")?.textContent).toContain("I sleep deeply");

  // A new root and store read simulate returning to the app with only device storage retained.
  await act(async () => { root.unmount(); });
  root = createRoot(container);
  await render(LibraryPage);
  expect(container.querySelector('a[href="/library/recording-1"]')?.textContent).toBe("I sleep deeply");
});
