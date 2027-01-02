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
} }));
jest.mock("../seams/kv", () => ({ kv: {} }));
jest.mock("../seams/audio", () => ({ audio: {} }));
jest.mock("../player/nowPlayingStore", () => ({ nowPlaying: { play: jest.fn(() => Promise.resolve()) } }));
jest.mock("../player/musicStore", () => ({ MUSIC_ENABLED: false }));
jest.mock("../reportFailure", () => ({ reportUnanswered: jest.fn() }));
jest.mock("../config", () => ({ PAYWALL_ENABLED: false }));
jest.mock("../creditsStore", () => ({ useCredits: () => null, fetchCredits: jest.fn(), refreshCredits: jest.fn() }));
jest.mock("../paywall/purchaseClient", () => ({ purchaseClient: {} }));
jest.mock("../paywall/PaywallSheet", () => ({ PaywallSheet: () => null }));
jest.mock("../accountStore", () => ({ useAccountView: () => ({ account: {} }) }));
jest.mock("../api", () => ({ api: { voices: jest.fn(() => Promise.resolve({ voices: [] })), rerecord: jest.fn() } }));
jest.mock("../ui/DeliverySection", () => ({ DeliverySection: () => null }));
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
import LibraryDetail from "../../app/(tabs)/library/[id]";

const WAIT = "Another recording is being made. Wait for it to finish.";
const rerecord = () => jest.requireMock("../api").api.rerecord as jest.Mock;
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
