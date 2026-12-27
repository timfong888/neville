import { readFileSync } from "node:fs";
import { join } from "node:path";

it("sends Edit-tab Deepen through the existing credits gate", () => {
  const screen = readFileSync(join(__dirname, "../../app/(tabs)/library/[id].tsx"), "utf8");
  expect(screen).toContain("const deepenNeedsGate = shouldGateDeepenPanel");
  expect(screen).toContain("deepenNeedsGate ? setPaywallOpen(true) : setDeepenIsActive(true)");
});

it("keeps expanded Voice controls in a contained internal scroller", () => {
  const voice = readFileSync(join(__dirname, "../ui/VoiceSection.tsx"), "utf8");
  expect(voice).toContain('testID={contained ? "contained-voice-controls" : undefined}');
  expect(voice).toContain("containedPanel: { flex: 1, minHeight: 0 }");
  expect(voice).toContain("scrollEnabled={contained}");
});

it("renders re-record progress and recovery feedback in the Voice tab", () => {
  const screen = readFileSync(join(__dirname, "../../app/(tabs)/library/[id].tsx"), "utf8");
  const voice = screen.slice(screen.indexOf('testID="recording-tab-voice"'), screen.indexOf('testID="recording-tab-edit"'));
  expect(voice).toContain('rrState.status === "recording"');
  expect(voice).toContain('rrState.status === "charged"');
  expect(voice).toContain('rrState.status === "done"');
  expect(voice).toContain("doneMessage(recording.editCount)");
  expect(voice).toContain('rrState.status === "failed"');
});
