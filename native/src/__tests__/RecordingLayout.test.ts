import { readFileSync } from "node:fs";
import { join } from "node:path";

it("places the fixed speaking line above transport in the recording hero", () => {
  const screen = readFileSync(join(__dirname, "../../app/(tabs)/library/[id].tsx"), "utf8");
  const hero = screen.slice(screen.indexOf("const hero ="), screen.indexOf("const tabPanel ="));
  expect(hero.indexOf("<CurrentLinePanel")).toBeGreaterThan(-1);
  expect(hero.indexOf("<CurrentLinePanel")).toBeLessThan(hero.indexOf("{/* Transport */}"));
});

it("opens voice controls in a bottom sheet so the full voice list is reachable", () => {
  const src = readFileSync(join(__dirname, "../../app/(tabs)/library/[id].tsx"), "utf8");
  // Sheet replaces the old inline accordion; page scroll is no longer needed for the voice tab.
  expect(src).toContain("VoiceSheet");
  expect(src).toContain("voiceSheetOpen");
  // Page scroll is not widened for the voice tab — the sheet handles its own scroll.
  const frame = src.slice(src.indexOf("<Screen hero="), src.indexOf("{tabPanel}"));
  expect(frame).not.toContain('selectedTab === "voice"');
});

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
  const voice = screen.slice(screen.indexOf('selectedTab === "voice"'), screen.indexOf('selectedTab === "edit"'));
  expect(voice).toContain('rrState.status === "recording"');
  expect(voice).toContain('rrState.status === "charged"');
  expect(voice).toContain('rrState.status === "done"');
  expect(voice).toContain("doneMessage(recording.editCount)");
  expect(voice).toContain('rrState.status === "failed"');
});
