// Layout test for GH-573: the Script label and its two option chips must share
// one row on the Create screen. This test verifies the style contract — it fails
// on current main because s.scriptRow did not exist (s.row had flexWrap: "wrap").

import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

const UI_SRC = join(import.meta.dirname, "../native/src/create/ui.tsx");
const INDEX_SRC = join(import.meta.dirname, "../native/app/(tabs)/create/index.tsx");

describe("Create screen Script row layout (GH-573)", () => {
  it("create/ui defines a scriptRow style", () => {
    const src = readFileSync(UI_SRC, "utf-8");
    expect(src).toContain("scriptRow:");
  });

  it("create/ui scriptRow has flexWrap nowrap", () => {
    const src = readFileSync(UI_SRC, "utf-8");
    // scriptRow line must contain "nowrap"
    const line = src.split("\n").find((l) => l.includes("scriptRow:"));
    expect(line).toBeDefined();
    expect(line).toContain("nowrap");
  });

  it("create/index.tsx uses s.scriptRow for the Script section", () => {
    const src = readFileSync(INDEX_SRC, "utf-8");
    expect(src).toContain("s.scriptRow");
  });

  it("s.row retains flexWrap wrap so example chips row still wraps", () => {
    const src = readFileSync(UI_SRC, "utf-8");
    const rowLine = src.split("\n").find((l) => /^\s+row:/.test(l));
    expect(rowLine).toBeDefined();
    expect(rowLine).toContain('"wrap"');
  });
});
