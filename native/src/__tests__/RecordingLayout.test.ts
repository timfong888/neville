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
  expect(frame).toContain('scrollEnabled={deepenIsActive}');
  expect(frame).not.toContain('selectedTab === "voice"');
});

it("sends Edit-tab Deepen through the existing credits gate", () => {
  const screen = readFileSync(join(__dirname, "../../app/(tabs)/library/[id].tsx"), "utf8");
  expect(screen).toContain("const deepenNeedsGate = shouldGateDeepenPanel");
  expect(screen).toContain("deepenNeedsGate ? setPaywallOpen(true) : setDeepenIsActive(true)");
});
