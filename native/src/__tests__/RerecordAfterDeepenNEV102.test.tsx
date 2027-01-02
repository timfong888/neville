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
  get: async (id: string) => (mockItems.has(id) ? { ...mockItems.get(id) } : null),
  subscribe: (f: () => void) => { mockSubs.add(f); return () => mockSubs.delete(f); },
  save: async (m: { id: string }, audio?: { bytes: Uint8Array }) => {
    if (audio && mockFull) throw new Error("disk full");
    if (audio) mockSaved.push(audio.bytes[0]);
    mockItems.set(m.id, m);
    mockSubs.forEach((f) => f());
  },
  remove: async (id: string) => { mockItems.delete(id); },
} }));
let mockFull = false;
/** The first byte of every recording the library took, in order. */
const mockSaved: number[] = [];
const mockFiles = new Map<string, string | Uint8Array>();
jest.mock("../seams/pendingStore", () => ({ pendingStore: require("../seams/pendingStoreCore").makeFilePendingStore({
  list: async () => [...mockFiles.keys()],
  readText: async (n: string) => mockFiles.get(n) ?? null,
  readBytes: async (n: string) => mockFiles.get(n) ?? null,
  write: async (n: string, d: string | Uint8Array) => void mockFiles.set(n, d),
  remove: async (n: string) => void mockFiles.delete(n),
}) }));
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
jest.mock("../ui/RerecordFailureFeedback", () => ({ RerecordFailureFeedback: ({ message }: { message: string }) => {
  const { Text } = require("react-native");
  return <Text>{message}</Text>;
} }));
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
import { makeFileLibrary } from "../seams/libraryCore";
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
const answer = (lines: string[], byte = 0) => ({ audio: new Uint8Array([byte]).buffer, mime: "audio/wav", voiceId: "v1", lines });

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

describe("the paid audio of a re-record is kept on the phone until it is saved (#1061)", () => {
  let n = 0;
  let id = "";
  const UNSAVED = "is paid for but could not be saved. Free some space on this phone, then tap Re-Record.";
  const recovery = () => require("../create/saveRecovery") as typeof import("../create/saveRecovery");
  const oneTry = () => { recovery().SAVE_DELAYS_MS.length = 1; };
  const replay = () => act(async () => { await recovery().replayPendingSaves(); });
  const relaunch = async () => { await restart(); oneTry(); };

  /** A paid recording (byte 1) arrived and the library refused it. */
  beforeEach(async () => {
    id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
    oneTry();
    mockSaved.length = 0;
    await start(id);
    mockFull = true;
    rerecord().mockResolvedValueOnce(answer(["I am calm."], 1));
    await tapRecord(id);
    expect(page(id).getByText(`Your recording ${UNSAVED}`)).toBeTruthy();
    expect(mockFiles.size).toBe(2);
    mockFull = false;
  });
  afterEach(() => { mockFull = false; mockFiles.clear(); jest.restoreAllMocks(); });

  it("after a restart it replaces the old recording with no request, and leaves nothing behind", async () => {
    await relaunch();
    await replay();
    expect(mockSaved).toEqual([1]);
    expect(mockItems.get(id)).toMatchObject({ hasAudio: true, recordedAt: expect.any(Number), hasUnrecordedEdit: false });
    expect(mockItems.get(id)).not.toHaveProperty("rerecord");
    expect(mockFiles.size).toBe(0);
    expect(mockDisk.has(`unfinishedRerecord:${id}`)).toBe(false);
    expect(rerecord()).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])("Re-Record 11 minutes later saves it and sends nothing (after a restart: %s)", async (again) => {
    if (again) { await relaunch(); await show(id); }
    jest.spyOn(Date, "now").mockReturnValue(Date.now() + 11 * 60_000);
    await tapRecord(id);
    expect(mockSaved).toEqual([1]);
    expect(mockFiles.size).toBe(0);
    expect(rerecord()).toHaveBeenCalledTimes(1);
  });

  it("when the save fails again the copy stays and nothing is sent, also with another voice", async () => {
    mockFull = true;
    await tapRecord(id);
    await fireEvent.press(page(id).getByText("Pick others"));
    await tapRecord(id);
    expect(page(id).getByText(`Your last recording ${UNSAVED} No recording was used.`)).toBeTruthy();
    expect(mockFiles.size).toBe(2);
    expect(rerecord()).toHaveBeenCalledTimes(1);
  });

  it("when the phone cannot say whether it keeps a copy, nothing is sent", async () => {
    await relaunch();
    jest.spyOn(require("../seams/pendingStore").pendingStore, "list").mockRejectedValue(new Error("unreadable"));
    await show(id);
    await tapRecord(id);
    expect(page(id).getByText(/could not be checked/)).toBeTruthy();
    expect(rerecord()).toHaveBeenCalledTimes(1);
  });

  it("with another voice it is saved first, then one request is sent, and a lost answer keeps that voice and id", async () => {
    await fireEvent.press(page(id).getByText("Pick others"));
    rerecord().mockImplementationOnce(async () => { expect(mockSaved).toEqual([1]); throw new Error("network"); });
    // The page shows the saved copy before the new request starts.
    let removed!: () => void;
    jest.spyOn(require("../seams/pendingStore").pendingStore, "remove").mockReturnValueOnce(new Promise<void>((r) => { removed = r; }));
    await tapRecord(id);
    await act(async () => { removed(); });
    expect(rerecord()).toHaveBeenCalledTimes(2);
    rerecord().mockResolvedValueOnce(answer(["I am calm."], 2));
    await tapRecord(id);
    const [, second, third] = rerecord().mock.calls;
    expect(second[1]).toBe("heygen-nadine");
    expect(third[1]).toBe("heygen-nadine");
    expect(third[2].attemptId).toBe(second[2].attemptId);
    expect(mockSaved).toEqual([1, 2]);
  });

  it("an edit made meanwhile stays, with its mark", async () => {
    await edit(id, "I am ready.");
    await replay();
    expect(mockSaved).toEqual([1]);
    expect(mockItems.get(id)).toMatchObject({ lines: ["I am ready."], hasUnrecordedEdit: true });
    expect(page(id).getByTestId("edited-not-recorded-banner")).toBeTruthy();
  });

  it("a newer recording is not overwritten", async () => {
    mockItems.set(id, { ...mockItems.get(id), recordedAt: 9 });
    await replay();
    expect(mockItems.get(id)).toMatchObject({ recordedAt: 9 });
    expect(mockFiles.size).toBe(0);
  });

  it("a deleted recording does not come back", async () => {
    mockItems.delete(id);
    await replay();
    expect(mockItems.has(id)).toBe(false);
    expect(mockSaved).toEqual([]);
    expect(mockFiles.size).toBe(0);
  });

  it("saved from Home, the page no longer asks for a tap, which would pay again", async () => {
    await replay();
    expect(page(id).queryByText(`Your recording ${UNSAVED}`)).toBeNull();
  });
});

it("the phone's library rejects when it cannot be read, so a kept copy is never dropped as deleted", async () => {
  const files = { list: async () => [], read: async () => "{broken", write: jest.fn(), move: jest.fn(), remove: jest.fn(), uri: async () => null };
  await expect(makeFileLibrary(files).get("any")).rejects.toThrow("could not be read");
});
