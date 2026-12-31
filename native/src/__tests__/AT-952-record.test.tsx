// AT-952 (NEV-78 B2): Record saves the recording once, then opens Home on it, paused.
// Plan: docs/design/record-returns-home.md, sections 3 and 6. The session and the save recovery are real.
import React from "react";
import { AccessibilityInfo } from "react-native";
import { act, fireEvent, render, type RenderResult } from "@testing-library/react-native";

const mockEvents: string[] = [];
let mockFocused = true;
let mockStatus = "idle";
let mockPrevented = false;
let mockStopFails = false;
jest.mock("expo-router", () => ({
  Redirect: () => null,
  Stack: { Screen: () => null },
  useIsFocused: () => mockFocused,
  usePreventRemove: (on: boolean) => { mockPrevented = on; },
  useRouter: () => ({
    // As the native stack does, a screen that is locked refuses to be removed.
    dismissTo: (to: string) => mockEvents.push(mockPrevented ? `refused dismissTo ${to}` : `dismissTo ${to}`),
    navigate: (to: string) => mockEvents.push(`navigate ${to}`),
    push: (to: string) => mockEvents.push(`push ${to}`),
  }),
}));
jest.mock("../player/nowPlayingStore", () => ({
  nowPlaying: {
    state: () => ({ status: mockStatus }),
    stop: () => {
      if (mockStopFails) throw new Error("no player");
      mockStatus = "idle";
      mockEvents.push("stop");
    },
    play: () => mockEvents.push("play"),
  },
  useNowPlaying: () => ({ status: mockStatus }),
}));
jest.mock("../player/homeSelection", () => ({ selectHome: (id: string) => mockEvents.push(`select ${id}`) }));

// Every request the screen or the session sends, by name.
const mockApi = jest.fn();
jest.mock("../api", () => ({ api: new Proxy({}, { get: (_t, name) => (...args: unknown[]) => mockApi(name, ...args) }) }));

type Item = { id: string; lines: string[]; hasAudio: boolean };
const mockLibrary = new Map<string, { item: Item; bytes: number[] }>();
let mockRefuse = false;
let mockGate: Promise<void> | null = null;
const mockSave = jest.fn();
jest.mock("../seams/library", () => ({
  library: {
    get: async (id: string) => mockLibrary.get(id)?.item ?? null,
    save: async (item: Item, audio: { bytes: Uint8Array }) => {
      mockSave();
      await mockGate;
      if (mockRefuse) throw new Error("disk full");
      mockLibrary.set(item.id, { item, bytes: [...audio.bytes] });
    },
  },
}));
jest.mock("../seams/pendingStore", () => {
  const kept = new Map();
  return { pendingStore: {
    put: async (it: { variation: Item }) => void kept.set(it.variation.id, it),
    list: async () => [...kept.values()],
    remove: async (id: string) => void kept.delete(id),
  } };
});
jest.mock("../seams/kv", () => ({ kv: { get: async () => null, set: async () => {}, remove: async () => {} } }));
jest.mock("../seams/settings", () => ({ settings: { read: async () => ({ voiceId: "gemini-kore" }), write: async () => true } }));
jest.mock("../accountStore", () => {
  const account = { enabled: true, user: { id: "u1", name: "Tim", email: "t@test.com", image: null } };
  return { useAccount: () => account, currentView: () => ({ account, checked: true }) };
});
jest.mock("../profileNameStore", () => ({ getFirstName: () => "" }));
jest.mock("../config", () => ({ PAYWALL_ENABLED: true }));
jest.mock("../creditsStore", () => ({ fetchCredits: async () => null, settleCreditsAfterPurchase: jest.fn(), useCredits: () => null }));
jest.mock("../paywall/purchaseClient", () => ({ purchaseClient: {} }));
jest.mock("../paywall/PaywallSheet", () => ({ PaywallSheet: () => null }));
jest.mock("../reference", () => ({ referenceText: () => "" }));
jest.mock("../ui/CopyCode", () => {
  const { Text } = require("react-native");
  return { CopyCode: ({ code }: { code: string }) => <Text>Copy code {code}</Text> };
});
jest.mock("../ui/PlaybackBar", () => ({ PlaybackBar: () => null }));
jest.mock("../create/WaitingPhrases", () => ({ WaitingPhrases: () => null }));
jest.mock("../create/GeneratingScreen", () => ({ GeneratingScreen: () => null }));
jest.mock("../ui/Screen", () => {
  const { Text, View } = require("react-native");
  return { Screen: ({ title, children, footer }: { title?: string; children?: React.ReactNode; footer?: React.ReactNode }) => <View><Text>{title}</Text>{children}{footer}</View> };
});
let mockDelivery: { disabled?: boolean } = {};
jest.mock("../ui/DeliverySection", () => ({ DeliverySection: (p: object) => { mockDelivery = p; return null; } }));
jest.mock("../appearanceContext", () => ({ useTheme: () => ({ colors: {}, type: {} }) }));

import ReviewScript from "../../app/(tabs)/create/script";
import { ApiError } from "@/lib/api/client";
import * as session from "../create/session";

const FIRST = [1, 1, 1];
const SECOND = [2, 2, 2, 2];
const FAILED = "Could not save your recording. Try saving again. This does not use another recording.";
const audio = (bytes: number[], extra = {}) => ({ audio: new Uint8Array(bytes).buffer, mime: "audio/wav", voiceId: "gemini-kore", source: "model", lines: ["I am calm."], ...extra });
const sent = (name: string) => mockApi.mock.calls.filter(([n]) => n === name).length;
const landed = () => {
  const [id] = [...mockLibrary.keys()].slice(-1);
  return [`select ${id}`, "dismissTo /create", "navigate /"];
};
const held = () => [...mockLibrary.values()].map((x) => x.bytes);

let screen: RenderResult;
/** Runs what is waiting, with the save's own retries (1 s, then 2 s). */
const settle = () => act(async () => { await jest.advanceTimersByTimeAsync(5_000); });
const button = (name: string) => screen.getByRole("button", { name });
const tap = async (name = "Record") => { await act(async () => { fireEvent.press(button(name)); }); await settle(); };
const type = (text: string) => act(async () => { fireEvent.changeText(screen.getByLabelText("Script"), text); });
async function review(made = {}, rerecorded = {}) {
  mockApi.mockImplementation(async (name: string) => name === "manifest" ? audio(FIRST, made) : audio(SECOND, rerecorded));
  session.edit({ want: "I am calm" });
  screen = await render(<ReviewScript />);
  await act(async () => { session.create(); });
  await settle();
  mockEvents.length = 0;
}

beforeEach(() => {
  jest.useFakeTimers();
  mockFocused = true;
  mockStatus = "idle";
  mockRefuse = false;
  mockStopFails = false;
  mockGate = null;
  mockLibrary.clear();
  mockSave.mockClear();
  mockApi.mockReset();
  session.reset();
});
afterEach(async () => {
  await screen.unmount();
  jest.useRealTimers();
});

const VARIANTS = [["unchanged", 0, FIRST], ["changed", 1, SECOND]] as const;
const change = async (variant: string) => { if (variant === "changed") await type("I am ready."); };

it("AT-952-1a: Record on an unchanged script saves once and sends no paid request", async () => {
  await review();
  mockApi.mockClear();
  await tap();
  expect(held()).toEqual([FIRST]);
  expect(mockSave).toHaveBeenCalledTimes(1);
  expect(mockApi).not.toHaveBeenCalled();
});

it("AT-952-1b: Record after an edit sends one paid request and saves that audio", async () => {
  await review();
  await type("I am ready.");
  await tap();
  expect(sent("rerecord")).toBe(1);
  expect(held()).toEqual([SECOND]);
  expect([...mockLibrary.values()][0].item.lines).toEqual(["I am ready."]);
});

it("AT-952-1b: Re-record with selected voice does the same, and shows its message when the voice fails", async () => {
  await review({ voiceId: "gemini-charon", requestedVoiceId: "gemini-kore" });
  const message = "The selected voice could not record this script. Try again.";
  mockApi.mockRejectedValueOnce(new ApiError(message, 502, "voice_failed"));
  await tap("Re-record with selected voice");
  expect(screen.getByText(message)).toBeTruthy();
  expect(held()).toEqual([]);

  await tap("Re-record with selected voice");
  expect(sent("rerecord")).toBe(2);
  expect(held()).toEqual([SECOND]);
  expect(mockEvents.slice(-3)).toEqual(landed());
});

it.each(VARIANTS)("AT-952-1c: a double tap saves once (%s)", async (variant, paid, bytes) => {
  await review();
  await change(variant);
  await act(async () => {
    const record = button("Record");
    fireEvent.press(record);
    fireEvent.press(record);
  });
  await settle();
  expect(sent("rerecord")).toBe(paid);
  expect(mockSave).toHaveBeenCalledTimes(1);
  expect(held()).toEqual([bytes]);
  expect(mockEvents.filter((e) => e === "navigate /")).toHaveLength(1);
});

it.each(VARIANTS)("AT-952-1f: leaving is blocked while saving (%s)", async (variant) => {
  await review();
  await change(variant);
  let open = () => {};
  mockGate = new Promise((r) => (open = r));
  await tap();

  expect(mockPrevented).toBe(true);
  for (const name of ["Saving…", "Cancel"]) expect(button(name)).toBeDisabled();
  expect(screen.getByLabelText("Script").props.editable).toBe(false);
  expect(screen.queryByLabelText("Clear script")).toBeNull();
  expect(mockDelivery.disabled).toBe(true);
  expect(mockEvents).toEqual(["stop"]);

  open();
  await settle();
  expect(mockPrevented).toBe(false);
  expect(mockEvents).toEqual(["stop", ...landed()]);
});

it.each(VARIANTS)("AT-952-2a: Record lands on Home with playback stopped (%s)", async (variant) => {
  await review();
  await change(variant);
  mockStatus = "playing";
  await act(async () => { fireEvent.press(button("Record")); });
  expect(mockEvents[0]).toBe("stop");
  await settle();
  expect(mockEvents).toEqual(["stop", ...landed()]);
});

it("AT-952-2c: a listener on another tab is not moved until they return", async () => {
  await review();
  mockFocused = false;
  await tap();
  expect(held()).toEqual([FIRST]);
  expect(mockEvents).toEqual(["stop"]);

  mockFocused = true;
  await screen.rerender(<ReviewScript />);
  expect(mockEvents).toEqual(["stop", ...landed()]);
});

it("AT-952-2c: other audio started meanwhile is left alone, and so is the Player", async () => {
  await review();
  mockFocused = false;
  await tap();
  mockStatus = "playing";
  mockFocused = true;
  await screen.rerender(<ReviewScript />);
  expect(mockEvents).toEqual(["stop", "dismissTo /create"]);
});

it("AT-952-5a: a failed save stays on Review and offers a retry", async () => {
  await review();
  mockRefuse = true;
  await tap();
  expect(screen.getByText(FAILED)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Record" })).toBeNull();
  expect(mockPrevented).toBe(false);
  expect(mockEvents).toEqual(["stop"]);

  // A playlist started on Home since then.
  mockStatus = "playing";
  mockRefuse = false;
  await tap("Try saving again");
  expect(held()).toEqual([FIRST]);
  expect(mockEvents).toEqual(["stop", "stop", ...landed()]);
});

it.each([
  ["unchanged", 0, FIRST, {}],
  ["changed", 1, SECOND, {}],
  // The answer names another requested voice, so Review still sees a voice change after the paid re-record.
  ["changed, voice id the server replaced", 1, SECOND, { voiceId: "gemini-charon", requestedVoiceId: "gemini-puck" }],
] as const)("AT-952-5b: the retry never sends a paid request (%s)", async (variant, paid, bytes, answer) => {
  await review({}, answer);
  if (paid) await type("I am ready.");
  mockRefuse = true;
  await tap();
  await tap("Try saving again");
  expect(screen.getByText(FAILED)).toBeTruthy();
  mockRefuse = false;
  await tap("Try saving again");
  expect(sent("rerecord")).toBe(paid);
  expect(held()).toEqual([bytes]);
});

it("AT-952-5b: an edit brings Record back, and undoing it brings the free retry back", async () => {
  await review({}, { voiceId: "gemini-charon", requestedVoiceId: "gemini-puck" });
  await type("I am ready.");
  mockRefuse = true;
  await tap();

  await type("I am strong.");
  expect(button("Record")).toBeTruthy();
  await type("I am ready.");
  expect(button("Try saving again")).toBeTruthy();
  await act(async () => session.pickTone("sleep"));
  expect(button("Record")).toBeTruthy();
  expect(screen.queryByText(FAILED)).toBeNull();

  mockRefuse = false;
  await tap();
  expect(sent("rerecord")).toBe(2);
  expect(mockEvents.slice(-3)).toEqual(landed());
});

// In the app React can render between the save marking itself done and the screen unlocking.
it("AT-952-1f: Home is not opened until the screen has unlocked", async () => {
  await review();
  const { promise, resolve: unlock } = Promise.withResolvers<void>();
  const save = session.save;
  const held = jest.spyOn(session, "save").mockImplementation(async () => {
    const id = await save();
    await promise;
    return id;
  });
  await tap();
  expect(session.getCreateState().savedId).not.toBe("");
  expect(mockEvents).toEqual(["stop"]);

  await act(async () => unlock());
  expect(mockEvents).toEqual(["stop", ...landed()]);
  held.mockRestore();
});

it("a failed re-record's support code is not shown under the save-failed message", async () => {
  await review();
  // The tone outlives `reset`, so an earlier case may have left either one.
  const tone = session.getCreateState().tone;
  mockRefuse = true;
  await tap();

  await act(async () => session.pickTone(tone === "sleep" ? "calm" : "sleep"));
  mockApi.mockRejectedValueOnce(new ApiError("No.", 502, "voice_failed", undefined, { supportCode: "abcd1234" }));
  await tap();
  expect(screen.getByText(/Copy code/)).toBeTruthy();

  await act(async () => session.pickTone(tone));
  expect(screen.getByText(FAILED)).toBeTruthy();
  expect(screen.queryByText(/Copy code/)).toBeNull();
});

it("Saving is announced, and the button reads as busy", async () => {
  const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
  await review();
  const { promise, resolve: open } = Promise.withResolvers<void>();
  mockGate = promise;
  await tap();
  expect(announce).toHaveBeenCalledWith("Saving…");
  expect(button("Saving…")).toBeBusy();
  open();
  await settle();
  announce.mockRestore();
});

it("Record still saves when stopping playback throws", async () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  await review();
  mockStopFails = true;
  await tap();
  expect(held()).toEqual([FIRST]);
  warn.mockRestore();
});

it("AT-952-6: a failed save and its retry send no refund or credit request", async () => {
  await review();
  await type("I am ready.");
  mockRefuse = true;
  await tap();
  mockRefuse = false;
  await tap("Try saving again");
  expect(mockApi.mock.calls.map(([name]) => name)).toEqual(["manifest", "rerecord"]);
});
