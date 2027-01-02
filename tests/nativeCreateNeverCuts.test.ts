// NEV-102 (4): Create's first box keeps every character, says how many to cut, and holds Create off
// above the limit. The real screen and the real Create session, on an in-memory device store.
import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create } from "react-test-renderer";

const h = vi.hoisted(() => ({ disk: new Map<string, string>(), manifest: vi.fn((_wish: { want: string }) => new Promise(() => {})) }));

vi.mock("react-native", async () => ({ ...(await import("./helpers/native-screen-mocks")).reactNativeMock, TextInput: "TextInput", Share: {} }));
vi.mock("expo-router", async () => {
  const R = await import("react");
  return { Link: "Link", useFocusEffect: (cb: () => void) => R.useEffect(cb, [cb]), useRouter: () => ({ push: vi.fn() }) };
});
vi.mock("@/native/src/seams/kv", () => ({
  kv: {
    get: async (k: string) => h.disk.get(k) ?? null,
    set: async (k: string, v: string) => (h.disk.set(k, v), true),
    remove: async (k: string) => void h.disk.delete(k),
  },
}));
vi.mock("@/native/src/seams/library", () => ({ library: {} }));
vi.mock("@/native/src/create/saveRecovery", () => ({ keepAndSave: vi.fn() }));
vi.mock("@/native/src/api", () => ({ api: { voices: async () => ({ voices: [] }), manifest: h.manifest, clientEvent: async () => {} } }));
vi.mock("@/native/src/config", () => ({ PAYWALL_ENABLED: false }));
vi.mock("@/native/src/accountStore", () => {
  const view = { account: null, checked: true };
  return { refreshAccount: async () => {}, useAccountView: () => view, currentView: () => view };
});
vi.mock("@/native/src/profileNameStore", () => ({ loadProfileName: async () => {}, useFirstName: () => "", getFirstName: () => "" }));
vi.mock("@/native/src/appearanceContext", async () => (await import("./helpers/native-screen-mocks")).createScriptAppearanceContextMock);
vi.mock("@/native/src/create/ui", async () => (await import("./helpers/native-screen-mocks")).createScriptUIMock);
vi.mock("@/native/src/ui/DeliverySection", async () => (await import("./helpers/native-screen-mocks")).createScriptDeliverySectionMock);
vi.mock("@/native/src/ui/PlaybackBar", async () => (await import("./helpers/native-screen-mocks")).createScriptPlaybackBarMock);
vi.mock("@/native/src/creditsStore", async () => (await import("./helpers/native-screen-mocks")).createScriptCreditsStoreMock);
vi.mock("@/native/src/paywall/purchaseClient", async () => (await import("./helpers/native-screen-mocks")).createScriptPurchaseClientMock);
vi.mock("@/native/src/paywall/PaywallSheet", async () => (await import("./helpers/native-screen-mocks")).createScriptPaywallSheetMock);
vi.mock("@/native/src/player/nowPlayingStore", async () => (await import("./helpers/native-screen-mocks")).createScriptNowPlayingStoreMock);
vi.mock("@/native/src/player/nowPlaying", () => ({ isActive: () => false }));
vi.mock("@/native/src/ui/Screen", async () => {
  const R = await import("react");
  return { Screen: ({ children, footer }: { children?: React.ReactNode; footer?: React.ReactNode }) => R.createElement("View", null, children, footer) };
});

/** A fresh start of the app: new module state, the same device store. */
async function openCreate() {
  vi.resetModules();
  const { default: Wish } = await import("@/native/app/(tabs)/create/index");
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(React.createElement(Wish)); });
  const box = () => r.root.findByType("TextInput" as never).props;
  const button = () => r.root.findByProps({ label: "Create my manifestation" }).props;
  const shows = (text: string) => r.root.findAll((n) => n.type === "Text" && n.children.join("") === text).length === 1;
  const type = (want: string) => act(async () => { box().onChangeText(want); });
  return { box, button, shows, type };
}

const words = (n: number) => "I am calm. ".repeat(40).slice(0, n - 1) + "!";

beforeEach(() => {
  vi.stubGlobal("__DEV__", false);
  h.disk.clear();
  h.manifest.mockClear();
});

describe("Create's first box never cuts", () => {
  it("keeps all 400 pasted characters, shows 120 to cut, and holds Create off", async () => {
    const s = await openCreate();
    await s.type(words(400));
    expect(s.box().maxLength).toBeUndefined();
    expect(s.box().value).toBe(words(400));
    expect(s.shows("120 characters to cut")).toBe(true);
    expect(s.button().disabled).toBe(true);
  });

  it("brings the whole draft back after a restart", async () => {
    await (await openCreate()).type(words(400));
    const s = await openCreate();
    expect(s.box().value).toBe(words(400));
    expect(s.shows("120 characters to cut")).toBe(true);
  });

  it("sends 280 characters, and counts a run of line breaks as the server does", async () => {
    const s = await openCreate();
    const wish = words(280).replace(" ", "\n\n\n");
    await s.type(wish);
    expect(s.shows("280 of 280 characters")).toBe(true);
    expect(s.button().disabled).toBe(false);
    await act(async () => { s.button().onPress(); });
    expect(h.manifest.mock.calls[0][0].want).toBe(wish);
  });
});
