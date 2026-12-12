import { readFileSync } from "node:fs";
import { join } from "node:path";

it("places the fixed speaking line above transport in the recording hero", () => {
  const screen = readFileSync(join(__dirname, "../../app/(tabs)/library/[id].tsx"), "utf8");
  const hero = screen.slice(screen.indexOf("const hero ="), screen.indexOf("const tabPanel ="));
  expect(hero.indexOf("<CurrentLinePanel")).toBeGreaterThan(-1);
  expect(hero.indexOf("<CurrentLinePanel")).toBeLessThan(hero.indexOf("{/* Transport */}"));
});

it("keeps page scrolling disabled for every recording tab, including Voice", () => {
  const screen = readFileSync(join(__dirname, "../../app/(tabs)/library/[id].tsx"), "utf8");
  const frame = screen.slice(screen.indexOf("<Screen hero="), screen.indexOf("{tabPanel}"));
  expect(frame).toContain('scrollEnabled={deepenIsActive || voiceExpanded}');
  expect(frame).not.toContain('selectedTab === "voice"');
});

it("sends Edit-tab Deepen through the existing credits gate", () => {
  const screen = readFileSync(join(__dirname, "../../app/(tabs)/library/[id].tsx"), "utf8");
  expect(screen).toContain("const deepenNeedsGate = shouldGateDeepenPanel");
  expect(screen).toContain("deepenNeedsGate ? setPaywallOpen(true) : setDeepenIsActive(true)");
});

it("enables page scrolling only when Voice settings are expanded", () => {
  const screen = readFileSync(join(__dirname, "../../app/(tabs)/library/[id].tsx"), "utf8");
  expect(screen).toContain("scrollEnabled={deepenIsActive || voiceExpanded}");
  expect(screen).toContain("onOpenChange={setVoiceExpanded}");
});

it("renders re-record progress and recovery feedback in the Voice tab", () => {
  const screen = readFileSync(join(__dirname, "../../app/(tabs)/library/[id].tsx"), "utf8");
  const voice = screen.slice(screen.indexOf('selectedTab === "voice"'), screen.indexOf('selectedTab === "edit"'));
  expect(voice).toContain('rrState.status === "recording"');
  expect(voice).toContain('rrState.status === "charged"');
  expect(voice).toContain('rrState.status === "failed"');
});
