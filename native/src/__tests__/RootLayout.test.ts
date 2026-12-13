import { readFileSync } from "node:fs";
import { join } from "node:path";

const layout = readFileSync(join(__dirname, "../../app/_layout.tsx"), "utf8");

it("imports ObserveRoot from expo-observe", () => {
  expect(layout).toContain('from "expo-observe"');
  expect(layout).toContain("ObserveRoot");
});

it("wraps the root layout with ObserveRoot.wrap", () => {
  expect(layout).toContain("ObserveRoot.wrap(Layout)");
  expect(layout).toMatch(/export default ObserveRoot\.wrap\(Layout\)/);
});

it("configures expo-router integration", () => {
  expect(layout).toContain('Observe.configure');
  expect(layout).toContain('"expo-router"');
});

it("imports useObserve from expo-observe", () => {
  expect(layout).toMatch(/import\s*\{[^}]*useObserve[^}]*\}\s*from\s*"expo-observe"/);
});

it("calls markInteractive in the splash-gate effect so TTI is recorded", () => {
  // useObserve() must be destructured in Layout
  expect(layout).toContain("const { markInteractive } = useObserve()");
  // markInteractive must be called in the same block that hides the splash
  const splashBlock = layout.slice(layout.indexOf("SplashScreen.hideAsync"), layout.indexOf("}, [fontsLoaded, settingsReady"));
  expect(splashBlock).toContain("markInteractive()");
});
