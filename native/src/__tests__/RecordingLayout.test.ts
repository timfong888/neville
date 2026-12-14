import { readFileSync } from "node:fs";
import { join } from "node:path";

it("places the fixed speaking line above transport in the recording hero", () => {
  const screen = readFileSync(join(__dirname, "../../app/(tabs)/library/[id].tsx"), "utf8");
  const hero = screen.slice(screen.indexOf("const hero ="), screen.indexOf("const tabPanel ="));
  expect(hero.indexOf("<CurrentLinePanel")).toBeGreaterThan(-1);
  expect(hero.indexOf("<CurrentLinePanel")).toBeLessThan(hero.indexOf("{/* Transport */}"));
});

it("voice tab uses a contained DeliverySection so controls below the viewport scroll", () => {
  const src = readFileSync(join(__dirname, "../../app/(tabs)/library/[id].tsx"), "utf8");
  // DeliverySection with contained+initiallyOpen handles its own scroll — no VoiceSheet needed.
  const voiceTab = src.slice(src.indexOf('selectedTab === "voice"'), src.indexOf('selectedTab === "edit"'));
  expect(voiceTab).toContain("DeliverySection");
  expect(voiceTab).toContain("contained");
  expect(voiceTab).toContain("voiceTabPanel");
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
