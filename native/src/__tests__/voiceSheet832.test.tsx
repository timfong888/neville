/** #832: the Recording screen's voice sheet must stay on screen, scroll and always close. */
import React from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { StyleSheet, Text } from "react-native";
import { act, fireEvent, render } from "@testing-library/react-native";
import { VoiceSheet } from "../ui/VoiceSheet";

jest.mock("../ui/VoiceSection", () => {
  const { Text: T } = require("react-native");
  return { VoiceSection: () => <T>voice list</T> };
});
jest.mock("../appearanceContext", () => ({
  useTheme: () => ({ colors: { nightRaised: "#000", border: "#111", line: "#111", accentText: "#00f", text: "#fff" } }),
}));

const base = {
  visible: true,
  voiceId: "v", voiceName: "V", speedStep: "normal" as const, cadenceStep: "natural" as const,
  onPickVoice: jest.fn(), onPickSpeed: jest.fn(), onPickCadence: jest.fn(),
};
const flat = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;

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
  expect(parseInt(max, 10)).toBeLessThanOrEqual(90);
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
  const handle = s.getByTestId("voice-sheet-handle");
  await fireEvent(handle, "responderGrant", { nativeEvent: { pageY: 100 } });
  await fireEvent(handle, "responderRelease", { nativeEvent: { pageY: 105 } });
  expect(onClose).toHaveBeenCalledTimes(1); // a tap is not a drag
  await fireEvent(handle, "responderGrant", { nativeEvent: { pageY: 100 } });
  await fireEvent(handle, "responderRelease", { nativeEvent: { pageY: 200 } });
  expect(onClose).toHaveBeenCalledTimes(2);
  const [modal] = s.container.queryAll((n) => n.type === "Modal");
  await act(async () => { modal.props.onRequestClose(); }); // Android back / web Escape
  expect(onClose).toHaveBeenCalledTimes(3);
});

it("832-4: the Recording screen uses this sheet, with the re-record action pinned", async () => {
  const src = readFileSync(join(__dirname, "../../app/(tabs)/create/recording.tsx"), "utf8");
  expect(src).toContain("<VoiceSheet");
  expect(src).not.toContain("<VoiceSection");
  const s = await render(<VoiceSheet {...base} onClose={() => {}} footer={<Text>Record with this voice</Text>} />);
  expect(inside(s.getByText("Record with this voice"), "voice-sheet-scroll")).toBe(false);
});
