// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { DeviceStore } from "@/lib/library/store";
import type { Manifestation } from "@/lib/library/model";

const account = vi.hoisted(() => ({ enabled: false }));
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "recording-1" }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => createElement("a", { href }, children) }));
vi.mock("@/lib/account/useAccount", () => ({ fetchAccount: async () => ({ enabled: account.enabled, user: account.enabled ? { id: "user" } : null }) }));
vi.mock("@/app/components/PlaylistPlayer", () => ({ default: () => null }));
vi.mock("@/app/components/SharePanel", () => ({ default: () => null }));
vi.mock("@/app/components/DeepenPanel", () => ({ DeepenPanel: () => null }));

import RecordingPage from "@/app/library/[id]/page";

let root: Root;
let container: HTMLDivElement;
const original: Manifestation = { id: "recording-1", title: "Original", want: "calm", firstName: "", lines: ["Old script"], voiceId: "", voiceName: "Device voice", hasAudio: false, createdAt: 1, updatedAt: 1 };

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("renames the current device record without replacing a newer script", async () => {
  const device = new DeviceStore();
  await device.saveManifestation(original);
  await device.updateManifestation({ ...original, lines: ["Newer script"] });
  await device.renameManifestation(original.id, "Renamed");
  expect((await device.load()).manifestations[0]).toMatchObject({ title: "Renamed", lines: ["Newer script"] });
});

it.each(["device", "account"] as const)("keeps a script saved while a %s title update is in flight", async (kind) => {
  account.enabled = kind === "account";
  const { promise: blocked, resolve: release } = Promise.withResolvers<void>();
  let stored = { ...original };
  const device = new DeviceStore();
  if (kind === "device") {
    await device.saveManifestation(original);
    const rename = DeviceStore.prototype.renameManifestation;
    vi.spyOn(DeviceStore.prototype, "renameManifestation").mockImplementation(async function (this: DeviceStore, id, title) {
      await blocked;
      return rename.call(this, id, title);
    });
  } else {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/library") return Response.json({ manifestations: [stored], playlists: [] });
      if (url.endsWith("/edit")) return Response.json({ editCount: 1 });
      if (init?.method === "PATCH") {
        const body = JSON.parse(init.body as string);
        expect(body).toEqual({ title: "Renamed" });
        await blocked;
        stored = { ...stored, title: body.title };
        return Response.json({});
      }
      if (init?.method === "PUT") {
        const m = JSON.parse((init.body as FormData).get("meta") as string) as Manifestation;
        stored = m;
        return Response.json({});
      }
      throw new Error(`Unexpected request: ${url}`);
    }));
  }

  await act(async () => { root.render(createElement(RecordingPage)); });
  await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="Edit title"]')!.click(); });
  const title = container.querySelector<HTMLInputElement>('input[aria-label="Edit title"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(title, "Renamed");
    title.dispatchEvent(new Event("input", { bubbles: true }));
    title.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await act(async () => { [...container.querySelectorAll("button")].find((b) => b.textContent === "Edit title and script")!.click(); });
  const script = container.querySelector<HTMLTextAreaElement>("#script")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(script, "Edited script");
    script.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Save without recording"))!.click(); });
  await act(async () => { release(); });

  const result = kind === "device" ? (await device.load()).manifestations[0] : stored;
  expect(result.title).toBe("Renamed");
  expect(result.lines).toEqual(["Edited script"]);
});
