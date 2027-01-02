/**
 * NEV-89: after a saved script edit the Edit Recording button reads "Review Voice Options",
 * and Record shows the Creating screen, then returns to Home.
 */
import React from "react";
import { act, fireEvent, render } from "@testing-library/react-native";

let mockId = "";
let mockFocused = true;
let mockTitle: string | undefined;
const mockDismissTo = jest.fn();
jest.mock("expo-router", () => ({
  Stack: { Screen: ({ options }: { options: { title?: string } }) => { mockTitle = options.title; return null; } },
  useFocusEffect: () => {},
  useIsFocused: () => mockFocused,
  useLocalSearchParams: () => ({ id: mockId }),
  useRouter: () => ({ dismissTo: mockDismissTo, navigate: jest.fn(), push: jest.fn(), back: jest.fn() }),
}));
jest.mock("../seams/library", () => ({ library: { get: jest.fn(), subscribe: () => () => {}, save: jest.fn(() => Promise.resolve()) } }));
jest.mock("../seams/kv", () => ({ kv: { get: async () => null, set: async () => true, remove: async () => {} } }));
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
jest.mock("../create/MagicDust", () => ({ MagicDust: () => null }));
jest.mock("../create/WaitingPhrases", () => ({ WaitingPhrases: () => null }));
jest.mock("../ui/Button", () => {
  const { Pressable, Text } = require("react-native");
  return { Button: ({ label, onPress }: { label: string; onPress?: () => void }) => <Pressable accessibilityRole="button" onPress={onPress}><Text>{label}</Text></Pressable> };
});
jest.mock("../create/GeneratingScreen", () => {
  const { Text } = require("react-native");
  const { GeneratingScreen } = jest.requireActual("../create/GeneratingScreen");
  return { GeneratingScreen: (props: object) => <><Text>creating-screen</Text><GeneratingScreen {...props} /></> };
});
jest.mock("../ui/Screen", () => {
  const { View } = require("react-native");
  return { Screen: ({ children, hero }: { children: React.ReactNode; hero?: React.ReactNode }) => <View>{hero}{children}</View> };
});
jest.mock("../appearanceContext", () => ({ useTheme: () => ({ colors: {}, type: {} }) }));

import LibraryDetail from "../../app/(tabs)/library/[id]";
import { GeneratingScreen } from "../create/GeneratingScreen";

const item = { title: "Sample", want: "calm", firstName: "User", lines: ["I am calm."], voiceId: "v1", voiceName: "Sample Voice", hasAudio: true, createdAt: 1, updatedAt: 1 };
const rerecord = () => jest.requireMock("../api").api.rerecord as jest.Mock;
const answer = () => ({ audio: new ArrayBuffer(1), mime: "audio/wav", voiceId: "v1", lines: ["I am ready."] });

beforeEach(() => {
  jest.clearAllMocks();
  mockFocused = true;
});

/** The re-record session is app-wide, so each test opens its own recording. */
async function open(id: string, over: object = {}) {
  mockId = id;
  jest.requireMock("../seams/library").library.get.mockResolvedValue({ ...item, ...over, id });
  const screen = await render(<LibraryDetail />);
  await act(async () => {});
  return screen;
}

async function saveScript(screen: Awaited<ReturnType<typeof open>>, script: string) {
  await fireEvent.press(screen.getByRole("tab", { name: "Edit" }));
  await fireEvent.press(screen.getByText("Edit full script"));
  await fireEvent.changeText(screen.getByLabelText("Script"), script);
  await fireEvent.press(screen.getByText("Save"));
}

async function recordEdit(id: string, over: object = {}, script = "I am ready.") {
  let resolve!: (value: unknown) => void;
  let reject!: (error: Error) => void;
  rerecord().mockReturnValue(new Promise((res, rej) => { resolve = res; reject = rej; }));
  const screen = await open(id, over);
  await saveScript(screen, script);
  await fireEvent.press(screen.getByText("Review Voice Options"));
  await fireEvent.press(screen.getByText("Re-Record"));
  return { screen, resolve, reject };
}

it("NEV-89-1: after a saved script edit the button reads Review Voice Options and opens Voice", async () => {
  const screen = await open("edited");
  await saveScript(screen, "I am ready.");

  await fireEvent.press(screen.getByRole("button", { name: "Review Voice Options" }));

  expect(screen.getByTestId("recording-tab-voice")).toBeTruthy();
  expect(rerecord()).not.toHaveBeenCalled();
});

it("NEV-89-2: an unchanged script keeps Re-Record and records on this page", async () => {
  rerecord().mockResolvedValue(answer());
  const screen = await open("unchanged");
  await saveScript(screen, "I am calm.");
  expect(screen.queryByText("Review Voice Options")).toBeNull();

  await fireEvent.press(screen.getByRole("tab", { name: "Voice" }));
  await fireEvent.press(screen.getByText("Re-Record"));
  await act(async () => {});

  expect(screen.queryByText("creating-screen")).toBeNull();
  expect(mockDismissTo).not.toHaveBeenCalled();
});

it("NEV-89-3: Record on an edited script shows Creating, then returns Home", async () => {
  const { screen, resolve } = await recordEdit("success");
  expect(screen.getByText("creating-screen")).toBeTruthy();
  expect(mockTitle).toBe("Creating…");
  expect(mockDismissTo).not.toHaveBeenCalled();

  await act(async () => { resolve(answer()); });

  // The Library index redirects to Home; the player is already playing this recording.
  expect(mockDismissTo).toHaveBeenCalledTimes(1);
  expect(mockDismissTo).toHaveBeenCalledWith("/library");
  expect(jest.requireMock("../player/nowPlayingStore").nowPlaying.play).toHaveBeenCalledWith(expect.objectContaining({ id: "success" }));
  expect(rerecord()).toHaveBeenCalledTimes(1);
});

it.each([
  ["a recording", "script-a", { want: "a red door by the harbor" }],
  ["a deepened recording", "deepened", { want: "the first parent's wish", parentId: "parent" }],
])("NEV-102: recording edited %s shows the saved script, not the wish", async (_name, id, over) => {
  const { screen, resolve } = await recordEdit(id, over, "I open script A.\nIt is done.");

  expect(screen.getByText("Current script")).toBeTruthy();
  expect(screen.getByText("I open script A. It is done.")).toBeTruthy();
  expect(screen.queryByText("Your wish")).toBeNull();
  expect(screen.queryByText(over.want)).toBeNull();
  // A request still out would hold the app-wide session into the next test.
  await act(async () => { resolve(answer()); });
});

it("NEV-102: the Creating screen still shows Your wish for Create", async () => {
  const screen = await render(<GeneratingScreen wish="a red door" making onRetry={jest.fn()} />);

  expect(screen.getByText("Your wish")).toBeTruthy();
  expect(screen.getByText("a red door")).toBeTruthy();
});

it("NEV-89-4: a failed recording leaves the Creating screen and stays on the recording", async () => {
  const { screen, reject } = await recordEdit("failure");

  await act(async () => { reject(new Error("Offline")); });

  expect(screen.queryByText("creating-screen")).toBeNull();
  expect(screen.getByText("Re-Record")).toBeTruthy();
  expect(mockDismissTo).not.toHaveBeenCalled();
});

it("NEV-89-5: a result that lands on another tab does not move the user until they come back", async () => {
  const { screen, resolve } = await recordEdit("away");
  mockFocused = false;
  await screen.rerender(<LibraryDetail />);

  await act(async () => { resolve(answer()); });
  expect(mockDismissTo).not.toHaveBeenCalled();

  mockFocused = true;
  await screen.rerender(<LibraryDetail />);
  expect(mockDismissTo).toHaveBeenCalledWith("/library");
});

it("NEV-102: a script too long for 40 rows is not saved, and stays in the editor", async () => {
  const screen = await open("too-long");
  const script = Array.from({ length: 41 }, () => "calm ".repeat(60).trim()).join("\n");
  await saveScript(screen, script);

  expect(jest.requireMock("../seams/library").library.save).not.toHaveBeenCalled();
  expect(screen.getByText("This script is too long to save. Shorten it a little.")).toBeTruthy();
  expect(screen.getByLabelText("Script").props.value).toBe(script);
});
