/**
 * NEV-102 (#1043): two Edit Recording pages can be open at once, as after a Deepen. Each keeps its own
 * Re-Record, and a recording being made keeps its place. Runs the real page and the real session.
 */
import React from "react";
import { act, fireEvent, render, within } from "@testing-library/react-native";

const mockRoute = React.createContext({ id: "", focused: true });
jest.mock("expo-router", () => {
  const { useContext } = require("react");
  return {
    Stack: { Screen: () => null },
    useFocusEffect: () => {},
    useIsFocused: () => useContext(mockRoute).focused,
    useLocalSearchParams: () => ({ id: useContext(mockRoute).id }),
    useRouter: () => ({ dismissTo: jest.fn(), navigate: jest.fn(), push: jest.fn(), back: jest.fn() }),
  };
});
const mockItems = new Map<string, Record<string, unknown>>();
const mockSubs = new Set<() => void>();
jest.mock("../seams/library", () => ({ library: {
  get: async (id: string) => ({ ...mockItems.get(id) }),
  subscribe: (f: () => void) => { mockSubs.add(f); return () => mockSubs.delete(f); },
  save: async (m: { id: string }) => { mockItems.set(m.id, m); mockSubs.forEach((f) => f()); },
  remove: async (id: string) => { mockItems.delete(id); },
} }));
const mockDisk = new Map<string, string>();
jest.mock("../seams/kv", () => ({ kv: {
  get: async (k: string) => mockDisk.get(k) ?? null,
  set: async (k: string, v: string) => !!mockDisk.set(k, v),
  remove: async (k: string) => void mockDisk.delete(k),
} }));
jest.mock("../seams/audio", () => ({ audio: {} }));
jest.mock("../player/nowPlayingStore", () => ({ nowPlaying: { play: jest.fn(() => Promise.resolve()) } }));
jest.mock("../player/musicStore", () => ({ MUSIC_ENABLED: false }));
jest.mock("../reportFailure", () => ({ reportUnanswered: jest.fn() }));
jest.mock("../config", () => ({ PAYWALL_ENABLED: false }));
jest.mock("../creditsStore", () => ({ useCredits: () => null, fetchCredits: jest.fn(), refreshCredits: jest.fn() }));
jest.mock("../paywall/purchaseClient", () => ({ purchaseClient: {} }));
jest.mock("../paywall/PaywallSheet", () => ({ PaywallSheet: () => null }));
jest.mock("../accountStore", () => ({ useAccountView: () => ({ account: {} }) }));
const mockRerecord = jest.fn();
jest.mock("../api", () => ({ api: { voices: jest.fn(() => Promise.resolve({ voices: [] })), rerecord: (...a: unknown[]) => mockRerecord(...a) } }));
jest.mock("../ui/DeliverySection", () => ({ DeliverySection: (p: Record<string, (v: string) => void>) => {
  const { Text } = require("react-native");
  return <Text onPress={() => { p.onPickVoice("heygen-nadine"); p.onPickTone("sleep"); p.onPickSpeed("faster"); p.onPickCadence("long"); }}>Pick others</Text>;
} }));
jest.mock("../ui/RerecordFailureFeedback", () => ({ RerecordFailureFeedback: () => null }));
jest.mock("../components/DeepenPanel", () => ({ DeepenPanel: () => null }));
jest.mock("../create/GeneratingScreen", () => ({ GeneratingScreen: () => null }));
jest.mock("../ui/Button", () => {
  const { Pressable, Text } = require("react-native");
  return { Button: ({ label, onPress, disabled }: { label: string; onPress?: () => void; disabled?: boolean }) => <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}><Text>{label}</Text></Pressable> };
});
jest.mock("../ui/Screen", () => {
  const { View } = require("react-native");
  return { Screen: ({ children, hero }: { children: React.ReactNode; hero?: React.ReactNode }) => <View>{hero}{children}</View> };
});
jest.mock("../appearanceContext", () => ({ useTheme: () => ({ colors: {}, type: {} }) }));

import { View } from "react-native";
import CurrentDetail from "../../app/(tabs)/library/[id]";

let LibraryDetail = CurrentDetail;
/** Loads the app's own modules again, so only what is on the phone is left. React itself is shared with the renderer. */
async function restart() {
  await screen.unmount();
  const shared = { react: React, native: jest.requireActual("react-native") };
  jest.resetModules();
  jest.doMock("react", () => shared.react);
  jest.doMock("react-native", () => shared.native);
  LibraryDetail = require("../../app/(tabs)/library/[id]").default;
  screen = await render(<Pages ids={[]} />);
}

const WAIT = "Another recording is being made. Wait for it to finish.";
const rerecord = () => mockRerecord;
const answer = (lines: string[]) => ({ audio: new ArrayBuffer(1), mime: "audio/wav", voiceId: "v1", lines });

/** The open pages, oldest first. Only the last has focus; the others stay mounted under it, as in the app. */
const Pages = ({ ids }: { ids: string[] }) => <>{ids.map((id, i) => (
  <mockRoute.Provider key={id} value={{ id, focused: i === ids.length - 1 }}><View testID={id}><LibraryDetail /></View></mockRoute.Provider>
))}</>;

let screen: Awaited<ReturnType<typeof render>>;
const page = (id: string) => within(screen.getByTestId(id));
const show = async (...ids: string[]) => { await screen.rerender(<Pages ids={ids} />); await act(async () => {}); };
const tapRecord = async (id: string) => { await fireEvent.press(page(id).getByText("Re-Record")); await act(async () => {}); };

async function edit(id: string, script: string) {
  await fireEvent.press(page(id).getByRole("tab", { name: "Edit" }));
  await fireEvent.press(page(id).getByText("Edit full script"));
  await fireEvent.changeText(page(id).getByLabelText("Script"), script);
  await fireEvent.press(page(id).getByText("Save"));
  await act(async () => {});
  await fireEvent.press(page(id).getByRole("tab", { name: "Voice" }));
}

/** Each test uses its own ids: the session is app-wide. */
async function start(...ids: string[]) {
  for (const id of ids) mockItems.set(id, { id, title: id, want: "calm", firstName: "User", lines: ["I am calm."], voiceId: "v1", voiceName: "Sample Voice", hasAudio: true, createdAt: 1, updatedAt: 1 });
  rerecord().mockReset();
  screen = await render(<Pages ids={[ids[0]]} />);
  await act(async () => {});
}

it("edit a recording, open another, go back: the banner shows and one tap sends one request", async () => {
  await start("edited", "deepened");
  await edit("edited", "I am ready.");
  await show("edited", "deepened");
  await show("edited");

  expect(page("edited").getByTestId("edited-not-recorded-banner")).toBeTruthy();
  rerecord().mockResolvedValue(answer(["I am ready."]));
  await tapRecord("edited");

  expect(rerecord()).toHaveBeenCalledTimes(1);
  expect(rerecord().mock.calls[0][0]).toEqual(["I am ready."]);
  expect(mockItems.get("edited")).toMatchObject({ lines: ["I am ready."], hasUnrecordedEdit: false });
});

it("a second recording opened during a re-record waits its turn, and the first is saved", async () => {
  await start("first", "second");
  await edit("first", "I am ready.");
  let finish!: (r: unknown) => void;
  rerecord().mockReturnValueOnce(new Promise((r) => { finish = r; }));
  await tapRecord("first");
  await show("first", "second");

  expect(page("second").getByText(WAIT)).toBeTruthy();
  await tapRecord("second");
  expect(rerecord()).toHaveBeenCalledTimes(1);
  // An edit saved meanwhile does not take the place either, and still shows its banner.
  await edit("second", "I am next.");
  expect(page("second").getByTestId("edited-not-recorded-banner")).toBeTruthy();

  await act(async () => { finish(answer(["I am ready."])); });
  expect(mockItems.get("first")).toMatchObject({ recordedAt: expect.any(Number), hasUnrecordedEdit: false });
  expect(page("second").queryByText(WAIT)).toBeNull();

  rerecord().mockResolvedValue(answer(["I am next."]));
  await tapRecord("second");
  expect(rerecord()).toHaveBeenCalledTimes(2);
  expect(rerecord().mock.calls[1][0]).toEqual(["I am next."]);
});

it("an answer lost before another recording was made is asked for again with the same attempt id", async () => {
  await start("lost", "between");
  rerecord().mockRejectedValue(new Error("network"));
  await tapRecord("lost");
  await show("lost", "between");
  await tapRecord("between");
  await show("lost");
  await tapRecord("lost");

  const ids = rerecord().mock.calls.map((c) => c[2].attemptId);
  expect(ids).toHaveLength(3);
  expect(ids[2]).toBe(ids[0]);
  expect(ids[1]).not.toBe(ids[0]);
});

it.each(["opening it again", "an app restart"])("an answer lost with other choices picked: after %s the choices and the attempt id come back", async (how) => {
  const id = `picked ${how}`;
  await start(id, "other");
  rerecord().mockRejectedValue(new Error("network"));
  await fireEvent.press(page(id).getByText("Pick others"));
  await tapRecord(id);
  await show("other");
  if (how === "an app restart") await restart();
  await show(id);
  await tapRecord(id);

  const [first, second] = rerecord().mock.calls;
  expect(first).toMatchObject([["I am calm."], "heygen-nadine", { tone: "sleep", speedStep: "faster", cadenceStep: "long" }]);
  expect(second.slice(0, 2)).toEqual(first.slice(0, 2));
  expect(second[2]).toMatchObject({ attemptId: first[2].attemptId, tone: "sleep", speedStep: "faster", cadenceStep: "long" });
});

it("deleting the recording removes its unfinished attempt, script included, from the phone", async () => {
  await start("deleted");
  mockDisk.clear();
  rerecord().mockRejectedValue(new Error("network"));
  await tapRecord("deleted");
  expect(mockDisk.size).toBe(1);
  await fireEvent.press(page("deleted").getByRole("tab", { name: "Edit" }));
  await fireEvent.press(page("deleted").getByText("Delete"));
  await fireEvent.press(page("deleted").getByText("Delete for good"));
  await act(async () => {});
  expect(mockDisk.size).toBe(0);
});
