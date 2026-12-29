// @vitest-environment happy-dom
// NEV-19 (#934): two web tabs share one free-recording count. Criterion 4 (no mobile,
// price or credit change) is a property of the diff and has no test.
// @ts-expect-error — global flag for react-test-renderer
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import Page from "@/app/page";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children?: React.ReactNode }) => React.createElement("a", { href }, children) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
vi.mock("@/app/components/Onboarding", () => ({ Onboarding: () => null, default: () => null }));

const fetcher = vi.fn((url: unknown) =>
  String(url) === "/api/manifest" ? new Promise<Response>(() => {}) : Promise.resolve(Response.json({ voices: [] })),
);
const requests = () => fetcher.mock.calls.filter(([url]) => url === "/api/manifest").length;
const tabs: ReactTestRenderer[] = [];

beforeEach(() => {
  window.localStorage.clear();
  fetcher.mockClear();
  vi.stubGlobal("fetch", fetcher);
});
afterEach(async () => {
  for (const tab of tabs.splice(0)) await act(async () => tab.unmount());
  vi.unstubAllGlobals();
});

async function openTab() {
  let tab!: ReactTestRenderer;
  await act(async () => { tab = create(React.createElement(Page)); });
  await act(async () => { tab.root.findByType("textarea").props.onChange({ target: { value: "I am calm" } }); });
  tabs.push(tab);
  return tab;
}
const pressCreate = (tab: ReactTestRenderer) =>
  act(async () => { tab.root.findAllByType("button").find((b) => b.children.join("") === "Create my manifestation")!.props.onClick(); });
const text = (tab: ReactTestRenderer) => JSON.stringify(tab.toJSON());
/** What the browser fires in every other tab after a localStorage change. */
const otherTabWrote = (count: string) =>
  act(async () => {
    window.localStorage.setItem("nv_free", count);
    window.dispatchEvent(new StorageEvent("storage", { key: "nv_free", newValue: count }));
  });

it("AT-934-1: a tab opened before another tab used the free recordings cannot record", async () => {
  const stale = await openTab();
  window.localStorage.setItem("nv_free", "2");
  await pressCreate(stale);
  expect(requests()).toBe(0);
  expect(text(stale)).toContain("You have used your free creations.");
});

it("AT-934-2: an open tab shows the other tab's recording without any action", async () => {
  const tab = await openTab();
  expect(text(tab)).toContain("2 free creations left");
  await otherTabWrote("1");
  expect(text(tab)).toContain("1 free creation left");
  await otherTabWrote("2");
  expect(text(tab)).toContain("You have used your free creations.");
});

it("AT-934-3: a tab waits while another tab is counting, then holds the limit", async () => {
  // One Web Lock queue for the browser; the other tab holds it first.
  const { promise: otherTab, resolve: release } = Promise.withResolvers<void>();
  let queue: Promise<unknown> = otherTab;
  vi.stubGlobal("navigator", {
    locks: {
      request: (_name: string, task: () => unknown) => {
        const run = queue.then(task);
        queue = run;
        return run;
      },
    },
  });
  window.localStorage.setItem("nv_free", "1");
  const tab = await openTab();
  await pressCreate(tab);
  await pressCreate(tab);
  expect(requests()).toBe(0);
  expect(window.localStorage.getItem("nv_free")).toBe("1");
  await act(async () => {
    window.localStorage.setItem("nv_free", "2");
    release();
    await queue;
  });
  expect(requests()).toBe(0);
  expect(window.localStorage.getItem("nv_free")).toBe("2");
  expect(text(tab)).toContain("You have used your free creations.");
});
