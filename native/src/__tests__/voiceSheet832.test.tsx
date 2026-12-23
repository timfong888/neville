/** #832: the Recording screen's voice sheet must stay on screen, scroll and always close. */
import React from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { StyleSheet, Text } from "react-native";
import { act, fireEvent, render } from "@testing-library/react-native";
import { VoiceSheet } from "../ui/VoiceSheet";

let mockBottom = 0;
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: mockBottom }),
}));
jest.mock("../ui/VoiceSection", () => {
  const { Text: T } = require("react-native");
  return { VoiceSection: () => <T>voice list</T> };
});
jest.mock("../appearanceContext", () => ({
  useTheme: () => ({ colors: { nightRaised: "#000", border: "#111", line: "#111", accentText: "#00f", text: "#fff", overlay: "rgba(0,0,0,0.6)" } }),
}));

const base = {
  visible: true,
  voiceId: "v", voiceName: "V", speedStep: "normal" as const, cadenceStep: "natural" as const,
  onPickVoice: jest.fn(), onPickSpeed: jest.fn(), onPickCadence: jest.fn(),
};
const flat = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;

afterEach(() => { mockBottom = 0; });

/** True when `node` sits inside the element with `testID`. */
function inside(node: any, testID: string): boolean {
  for (let n = node; n; n = n.parent) if (n.props.testID === testID) return true;
  return false;
}

it("832-1: the header and close control are outside the scroll area and the sheet leaves the top visible", async () => {
  const s = await render(<VoiceSheet {...base} onClose={() => {}} />);
  expect(inside(s.getByLabelText("Close"), "voice-sheet-scroll")).toBe(false);
  expect(s.getByRole("header")).toBeTruthy();
  const max = flat(s.getByTestId("voice-sheet")).maxHeight as string;
  expect(max).toBe("88%");
});

it("832-2: the voice list scrolls inside its own area", async () => {
  const s = await render(<VoiceSheet {...base} onClose={() => {}} />);
  expect(inside(s.getByText("voice list"), "voice-sheet-scroll")).toBe(true);
  const style = flat(s.getByTestId("voice-sheet-scroll"));
  // flex: 1 has a zero basis and collapses inside a max-height sheet; shrink-to-fit scrolls.
  expect(style.flexShrink).toBe(1);
  expect(style.flex).toBeUndefined();
});

it("832-3: close button, drag down and back all dismiss", async () => {
  const onClose = jest.fn();
  const s = await render(<VoiceSheet {...base} onClose={onClose} />);
  await fireEvent.press(s.getByLabelText("Close"));
  expect(onClose).toHaveBeenCalledTimes(1);
  onClose.mockClear();
  const handle = s.getByTestId("voice-sheet-handle");
  await fireEvent(handle, "responderGrant", { nativeEvent: { pageY: 100 } });
  await fireEvent(handle, "responderRelease", { nativeEvent: { pageY: 105 } });
  expect(onClose).not.toHaveBeenCalled(); // a small drag (< 40 pt) is not a close gesture
  await fireEvent(handle, "responderGrant", { nativeEvent: { pageY: 100 } });
  await fireEvent(handle, "responderRelease", { nativeEvent: { pageY: 200 } });
  expect(onClose).toHaveBeenCalledTimes(1);
  const modal = s.getByTestId("voice-sheet-modal");
  await act(async () => { modal.props.onRequestClose(); }); // Android back / web Escape
  expect(onClose).toHaveBeenCalledTimes(2);
});

it("832-4: the Recording screen uses this sheet, with the re-record action pinned", async () => {
  const src = readFileSync(join(__dirname, "../../app/(tabs)/create/recording.tsx"), "utf8");
  expect(src).toContain("<VoiceSheet");
  expect(src).not.toContain("<VoiceSection");
  const s = await render(<VoiceSheet {...base} onClose={() => {}} footer={<Text>Record with this voice</Text>} />);
  expect(inside(s.getByText("Record with this voice"), "voice-sheet-scroll")).toBe(false);
});

it("832-5: the backdrop dims the screen behind the sheet", async () => {
  const s = await render(<VoiceSheet {...base} onClose={() => {}} />);
  expect(flat(s.getByTestId("voice-sheet-backdrop")).backgroundColor).toBe("rgba(0,0,0,0.6)");
});

it.each([[34, 34], [0, 16]])("832-6: a bottom inset of %i leaves %i under Done", async (bottom, expected) => {
  mockBottom = bottom;
  const s = await render(<VoiceSheet {...base} onClose={() => {}} />);
  expect(flat(s.getByLabelText("Done")).marginBottom).toBe(expected);
});

it("832-7: a release with no grant, or after a finished drag, does not close", async () => {
  const onClose = jest.fn();
  const s = await render(<VoiceSheet {...base} onClose={onClose} />);
  const handle = s.getByTestId("voice-sheet-handle");
  await fireEvent(handle, "responderRelease", { nativeEvent: { pageY: 500 } });
  expect(onClose).not.toHaveBeenCalled();
  await fireEvent(handle, "responderGrant", { nativeEvent: { pageY: 100 } });
  await fireEvent(handle, "responderTerminate", { nativeEvent: { pageY: 100 } });
  await fireEvent(handle, "responderRelease", { nativeEvent: { pageY: 500 } });
  expect(onClose).not.toHaveBeenCalled();
});

it("832-8: the Recording screen disables the voice controls during playback and re-recording", () => {
  const src = readFileSync(join(__dirname, "../../app/(tabs)/create/recording.tsx"), "utf8");
  const sheet = src.slice(src.indexOf("<VoiceSheet"), src.indexOf("{/* More menu */}"));
  expect(sheet).toContain("disabled={playing || rerecording}");
});

it("832-9: the handle refuses to give up the responder during a drag", async () => {
  const s = await render(<VoiceSheet {...base} onClose={() => {}} />);
  const handle = s.getByTestId("voice-sheet-handle");
  const mayTerminate = () => handle.props.onResponderTerminationRequest() as boolean;
  expect(mayTerminate()).toBe(true);
  await fireEvent(handle, "responderGrant", { nativeEvent: { pageY: 100 } });
  expect(mayTerminate()).toBe(false);
  await fireEvent(handle, "responderRelease", { nativeEvent: { pageY: 105 } });
  expect(mayTerminate()).toBe(true);
});
