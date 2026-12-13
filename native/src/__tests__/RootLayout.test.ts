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
