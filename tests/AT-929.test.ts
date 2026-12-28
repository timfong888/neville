// #929: a faint x inside the Create script box clears it (native).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { create, type ReactTestInstance } from "react-test-renderer";

const state = vi.hoisted(() => ({ want: "" }));
const session = vi.hoisted(() => ({
  create: vi.fn(), edit: vi.fn(), load: vi.fn(), pickCadence: vi.fn(), pickSpeed: vi.fn(),
  pickTone: vi.fn(), pickVoice: vi.fn(), reset: vi.fn(), setScriptMode: vi.fn(),
}));

vi.mock("react-native", async () => ({ ...(await import("./helpers/native-screen-mocks")).reactNativeMock, TextInput: "TextInput", Share: {} }));
vi.mock("expo-router", () => ({ Link: "Link", useFocusEffect: () => {}, useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/native/src/appearanceContext", () => ({ useTheme: () => ({ colors: { muted: "muted-colour" } }) }));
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
  ...session,
  useCreate: () => ({ want: state.want, used: 0, making: false, gate: false, scriptMode: "enhance" }),
}));
vi.mock("@/native/src/ui/Screen", () => ({ Screen: ({ children }: { children?: unknown }) => children }));

import Wish from "@/native/app/(tabs)/create/index";

const focus = vi.fn();

async function render(want: string) {
  state.want = want;
  let screen!: ReturnType<typeof create>;
  await act(async () => {
    screen = create(createElement(Wish), { createNodeMock: (e) => (String(e.type) === "TextInput" ? { focus } : null) });
  });
  return screen.root;
}
const clearButtons = (root: ReactTestInstance) =>
  root.findAll((n) => String(n.type) === "Pressable" && n.props.accessibilityLabel === "Clear script");
const press = (root: ReactTestInstance) => act(() => clearButtons(root)[0].props.onPress());

beforeEach(() => {
  vi.stubGlobal("__DEV__", false);
  vi.clearAllMocks();
});

describe("#929 clear the script box", () => {
  it("AT-929-1: the x shows only while the box holds text", async () => {
    expect(clearButtons(await render("I am calm"))).toHaveLength(1);
    expect(clearButtons(await render(""))).toHaveLength(0);
  });

  it("AT-929-2: pressing it empties the box and puts the cursor in it", async () => {
    await press(await render("I am calm"));
    expect(session.edit).toHaveBeenCalledWith({ want: "" });
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it("AT-929-3: pressing it changes only the text in the box", async () => {
    const root = await render("I am calm");
    vi.clearAllMocks();
    await press(root);
    const called = Object.entries(session).filter(([, fn]) => fn.mock.calls.length).map(([name]) => name);
    expect(called).toEqual(["edit"]);
    expect(session.edit.mock.calls).toEqual([[{ want: "" }]]);
  });

  it("AT-929-4: the x is faint, large enough to tap and labelled", async () => {
    const [x] = clearButtons(await render("I am calm"));
    expect(x.props.accessibilityRole).toBe("button");
    const box = Object.assign({}, ...[x.props.style].flat());
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    const glyph = Object.assign({}, ...[x.find((n) => String(n.type) === "Text").props.style].flat());
    expect(glyph.color).toBe("muted-colour");
    expect(glyph.opacity).toBeLessThan(1);
  });
});
