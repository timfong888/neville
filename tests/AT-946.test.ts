// @vitest-environment happy-dom
// #946: web Create has no Script label. The iPhone criteria are in native/src/__tests__/AT-927-voice-lock.test.tsx.
import { expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

vi.mock("next/link", () => ({ default: ({ children }: { children: React.ReactNode }) => createElement("a", null, children) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/app/components/Onboarding", () => ({ default: () => null }));
vi.mock("@/app/components/NevilleQuotesFade", () => ({ NevilleQuotesFade: () => null }));
vi.mock("@/app/components/WaitingPhrasesWeb", () => ({ WaitingPhrasesWeb: () => null }));
vi.mock("@/lib/musicBed", () => ({ MusicBed: class {}, prefetchMusic: () => {}, speechOf: () => [] }));

import WebCreate from "@/app/page";

it("AT-946-1: Create has no Script label (web)", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ voices: [] })));
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  await act(async () => { root.render(createElement(WebCreate)); });
  const texts = [...container.querySelectorAll("span, label")].map((e) => e.textContent);
  expect(texts).not.toContain("Script");
  expect(container.textContent).toContain("Exactly my words");
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
