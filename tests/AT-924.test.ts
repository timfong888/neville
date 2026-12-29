// @vitest-environment happy-dom
// #924: the create screen is titled "Write Your I AM" and drops two lines of copy, on web and native.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import React, { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { create } from "react-test-renderer";

vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => createElement("a", { href }, children) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/app/components/Onboarding", () => ({ default: () => null }));
vi.mock("@/app/components/NevilleQuotesFade", () => ({ NevilleQuotesFade: () => null }));
vi.mock("@/app/components/WaitingPhrasesWeb", () => ({ WaitingPhrasesWeb: () => null }));
vi.mock("@/lib/musicBed", () => ({ MusicBed: class {}, prefetchMusic: () => {}, speechOf: () => [] }));

vi.mock("react-native", async () => ({ ...(await import("./helpers/native-screen-mocks")).reactNativeMock, TextInput: "TextInput", Share: {} }));
vi.mock("expo-router", () => ({ Link: "Link", useFocusEffect: () => {}, useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/native/src/appearanceContext", async () => (await import("./helpers/native-screen-mocks")).createScriptAppearanceContextMock);
vi.mock("@/native/src/create/ui", async () => (await import("./helpers/native-screen-mocks")).createScriptUIMock);
vi.mock("@/native/src/ui/DeliverySection", () => ({ DeliverySection: "DeliverySection" }));
vi.mock("@/native/src/ui/PlaybackBar", () => ({ PlaybackBar: "PlaybackBar" }));
vi.mock("@/native/src/paywall/PaywallSheet", () => ({ PaywallSheet: "PaywallSheet" }));
vi.mock("@/native/src/paywall/purchaseClient", () => ({ purchaseClient: {} }));
vi.mock("@/native/src/player/nowPlayingStore", async () => (await import("./helpers/native-screen-mocks")).createScriptNowPlayingStoreMock);
vi.mock("@/native/src/config", () => ({ PAYWALL_ENABLED: false }));
vi.mock("@/native/src/api", () => ({ api: { voices: () => new Promise(() => {}) } }));
vi.mock("@/native/src/accountStore", () => ({ useAccountView: () => ({ account: null, checked: true }), refreshAccount: vi.fn() }));
vi.mock("@/native/src/creditsStore", () => ({ useCredits: () => null, fetchCredits: vi.fn(), settleCreditsAfterPurchase: vi.fn() }));
vi.mock("@/native/src/profileNameStore", () => ({ useFirstName: () => "", loadProfileName: vi.fn() }));
vi.mock("@/native/src/create/session", () => ({
  useCreate: () => ({ want: "", used: 0, making: false, gate: false, scriptMode: "enhance" }),
  create: vi.fn(), edit: vi.fn(), load: vi.fn(), pickCadence: vi.fn(), pickSpeed: vi.fn(),
  pickTone: vi.fn(), pickVoice: vi.fn(), reset: vi.fn(), setScriptMode: vi.fn(),
}));
// The real shell draws `title` as the page heading; this one keeps that and drops the layout.
vi.mock("@/native/src/ui/Screen", async () => {
  const R = await import("react");
  return {
    Screen: ({ title, children }: { title?: string; children?: React.ReactNode }) =>
      R.createElement("View", null, R.createElement("Heading", null, title), children),
  };
});

import WebCreate from "@/app/page";
import NativeCreate from "@/native/app/(tabs)/create/index";

const TITLE = "Write Your I AM";
const web = { title: "", text: "", boxName: "" };
const native = { title: "", text: "", boxName: "" };
let nativeBoxStyle: unknown;

beforeAll(async () => {
  vi.stubGlobal("__DEV__", false);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ voices: [] })));
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  await act(async () => { root.render(createElement(WebCreate)); });
  const box = container.querySelector("#want")!;
  web.title = container.querySelector("h1")!.textContent!;
  web.text = container.textContent!;
  web.boxName = box.getAttribute("aria-label") ?? container.querySelector('label[for="want"]')?.textContent ?? "";
  act(() => root.unmount());
  container.remove();

  let screen!: ReturnType<typeof create>;
  await act(async () => { screen = create(createElement(NativeCreate)); });
  native.title = String(screen.root.find((n) => String(n.type) === "Heading").props.children);
  native.text = JSON.stringify(screen.toJSON());
  native.boxName = screen.root.find((n) => String(n.type) === "TextInput").props.accessibilityLabel ?? "";
  nativeBoxStyle = screen.root.find((n) => String(n.type) === "TextInput").props.style;
});
afterAll(() => vi.unstubAllGlobals());

describe.each([["web", web], ["native", native]])("#924 create screen (%s)", (_, screen) => {
  it('AT-1: the title reads "Write Your I AM"', () => {
    expect(screen.title).toBe(TITLE);
  });
  it('AT-2: "Type what you want" is gone', () => {
    expect(screen.text).not.toContain("Type what you want");
  });
  it('AT-3: the "No sign-up…" line is gone', () => {
    expect(screen.text).not.toContain("No sign-up");
  });
  it('AT-4: the "What is already yours" line is gone', () => {
    expect(screen.text).not.toContain("What is already yours");
  });
  it("AT-5: screen readers still hear a name for the wish box", () => {
    expect(screen.boxName).toBe(TITLE);
  });
});

describe.each([["web", web], ["native", native]])("#942 create screen (%s)", (_, screen) => {
  it('AT-942-1: the "Write it as" line is gone', () => {
    expect(screen.text).not.toContain("Write it as");
  });
  it("AT-942-2: the Neville quote above the script box is gone", () => {
    expect(screen.text).not.toContain("To feel I will be");
  });
});

it("AT-942-3: the iPhone script box takes the freed space", () => {
  const style = Object.assign({}, ...[nativeBoxStyle].flat(Infinity)) as { minHeight?: number };
  expect(style.minHeight).toBe(184);
});
