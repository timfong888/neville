/**
 * #615: a double-tap on the Recording screen's "Record with this voice" sends one request.
 * https://github.com/timfong888/neville/issues/615
 */
import React from "react";
import { act, fireEvent, render } from "@testing-library/react-native";

const mockState = {
  making: false, gate: false, used: 0, savedId: "",
  made: { title: "Neville", lines: ["I am calm."], attemptId: "a1", recording: { audio: new ArrayBuffer(0), mime: "audio/m4a", voiceId: "v1" } },
  voiceId: "v1", voiceName: "Voice 1", speedStep: "slower", cadenceStep: "natural", tone: "soft",
};

jest.mock("expo-router", () => ({
  Redirect: () => null,
  Stack: { Screen: () => null },
  useRouter: () => ({ back: jest.fn(), navigate: jest.fn(), dismissTo: jest.fn() }),
}));
jest.mock("../create/session", () => ({ canSpeak: () => true, updateMade: jest.fn(), useCreate: () => mockState }));
// Auto-play ends at once, so the screen is idle when the taps land.
jest.mock("../create/playback", () => ({
  play: (_m: unknown, h: { onEnd: () => void }) => (h.onEnd(), { stop: () => {}, active: () => false }),
}));
jest.mock("../api", () => ({ api: { rerecord: jest.fn(() => new Promise(() => {})) } }));
jest.mock("@/lib/api/client", () => ({ ApiError: class ApiError extends Error {} }));
jest.mock("@/lib/createGate", () => ({ canCreate: () => true, isSignedIn: () => true }));
jest.mock("../accountStore", () => ({ useAccount: () => ({}) }));
jest.mock("../player/bellStore", () => ({ useBell: () => false, setBell: jest.fn() }));
jest.mock("../player/musicStore", () => ({ useMusic: () => null, MUSIC_ENABLED: false }));
jest.mock("../seams/music", () => ({ musicPlayer: {} }));
jest.mock("../appearanceContext", () => ({ useTheme: () => ({ colors: {}, type: { h1: {} } }) }));
jest.mock("../theme", () => ({ space: { sm: 8, md: 12, lg: 16, xl: 20 }, radius: { sm: 8, md: 12, lg: 16, pill: 999 } }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: 0 }),
}));
jest.mock("../reference", () => ({ referenceText: () => "ref" }));
jest.mock("../ui/CopyCode", () => ({ CopyCode: () => null }));
jest.mock("../ui/PlayOptions", () => ({ PlayOptions: () => null }));
jest.mock("../ui/VoiceSection", () => ({ VoiceSection: () => null }));
jest.mock("../create/WaitingPhrases", () => ({ WaitingPhrases: () => null }));
jest.mock("../ui/Screen", () => ({ Screen: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
jest.mock("../create/ui", () => ({
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => {
    const { Button } = require("react-native");
    return <Button title={label} onPress={onPress} />;
  }, Gate: () => null, useCreateStyles: () => ({}),
}));

import Recording from "../../app/(tabs)/create/recording";
import { api } from "../api";
import { updateMade } from "../create/session";

it("#887 round 2: fallback keeps free continuation and Undo separate from paid retry", async () => {
  const original = { ...mockState };
  mockState.voiceId = "v2";
  mockState.made = { ...original.made, recording: { ...original.made.recording, requestedVoiceId: "v2" } } as typeof mockState.made;
  jest.mocked(api.rerecord).mockClear().mockResolvedValueOnce({ audio: new ArrayBuffer(1), mime: "audio/m4a", voiceId: "v3", lines: ["New words."], source: "model" });
  jest.mocked(updateMade).mockImplementation(async (audio, mime, voiceId, lines, _starts, _ends, requestedVoiceId) => {
    mockState.made = { ...mockState.made, lines, recording: { audio, mime, voiceId, requestedVoiceId } } as typeof mockState.made;
  });
  try {
    const screen = await render(<Recording />);
    const press = async (name: string) => { await fireEvent.press(screen.getByRole("button", { name })); };
    await press("Voice: Voice 1");
    await press("Record this");
    expect(api.rerecord).not.toHaveBeenCalled();
    await press("More options");
    await press("Edit script");
    await fireEvent.changeText(screen.getByLabelText("Script"), "New words.");
    await fireEvent.press(screen.getByRole("button", { name: /Re-record/i }));
    expect(api.rerecord).toHaveBeenCalledTimes(1);
    await press("More options");
    await press("Edit script");
    expect(screen.getByRole("button", { name: "Record this" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Re-record with selected voice" })).toBeTruthy();
    await press("Undo re-record");
    expect(mockState.made.lines).toEqual(original.made.lines);
    expect(mockState.made.recording.voiceId).toBe(original.made.recording.voiceId);
    expect(api.rerecord).toHaveBeenCalledTimes(1);
  } finally {
    Object.assign(mockState, original);
    jest.mocked(api.rerecord).mockClear().mockImplementation(() => new Promise(() => {}));
    jest.mocked(updateMade).mockReset();
  }
});

it("#615: a double-tap on Record with this voice sends one request with one attempt id", async () => {
  const screen = await render(<Recording />);
  // A different voice from the recording's offers the re-record button.
  mockState.voiceId = "v2";
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Voice: Voice 1" })); });
  const record = screen.getByRole("button", { name: "Record with this voice" });
  await act(async () => {
    fireEvent.press(record);
    fireEvent.press(record);
  });

  const calls = (api.rerecord as jest.Mock).mock.calls;
  expect(calls).toHaveLength(1);
  expect(calls[0][2].attemptId).toMatch(/^[0-9a-f-]{36}$/);
});

it("#887 round 1: Recording retries the originally requested voice without changing tone", async () => {
  jest.mocked(api.rerecord).mockClear();
  const original = mockState.made.recording;
  const voiceId = mockState.voiceId;
  const fallback = { ...original, requestedVoiceId: "v2" };
  mockState.made.recording = fallback;
  mockState.voiceId = "v2";
  try {
    const screen = await render(<Recording />);
    await fireEvent.press(screen.getByRole("button", { name: "Voice: Voice 1" }));
    await fireEvent.press(screen.getByRole("button", { name: "Record with this voice" }));
    expect(api.rerecord).toHaveBeenCalledWith(mockState.made.lines, "v2", expect.objectContaining({ tone: "soft" }));
  } finally {
    mockState.made.recording = original;
    mockState.voiceId = voiceId;
  }
});

it("does not offer another paid take for an unsupported fixed-voice speed change", async () => {
  const original = mockState.made.recording;
  mockState.made.recording = { ...original, voiceId: "orpheus-tara", voiceRoute: "adult" } as typeof original;
  mockState.voiceId = "v1";
  mockState.speedStep = "slower";
  (api.rerecord as jest.Mock).mockClear();
  try {
    const screen = await render(<Recording />);
    mockState.speedStep = "faster";
    await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Voice: Voice 1" })); });
    expect(screen.queryByRole("button", { name: /Record with/i })).toBeNull();
    expect(api.rerecord).not.toHaveBeenCalled();
  } finally {
    mockState.made.recording = original;
    mockState.speedStep = "slower";
  }
});
