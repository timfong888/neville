import { readFileSync } from "node:fs";
import { join } from "node:path";

let DETAIL_SRC: string;
let CLP_SRC: string;
let MODEL_SRC: string;

beforeAll(() => {
  DETAIL_SRC = readFileSync(join(__dirname, "../../app/(tabs)/library/[id].tsx"), "utf8");
  CLP_SRC = readFileSync(join(__dirname, "../ui/CurrentLinePanel.tsx"), "utf8");
  MODEL_SRC = readFileSync(join(__dirname, "../../../lib/library/model.ts"), "utf8");
});

// ── Accessibility fixes ──────────────────────────────────────────────────────

describe("N443 accessibility", () => {
  it("skip buttons have minWidth: 44 for touch-target compliance", () => {
    expect(DETAIL_SRC).toMatch(/skipBtn:.*minWidth:\s*44/s);
  });

  it("bell switch says 'between repeats' not 'between plays'", () => {
    expect(DETAIL_SRC).toContain("between repeats");
    expect(DETAIL_SRC).not.toContain("between plays");
  });

  it("CurrentLinePanel has accessibilityLabel in all phases", () => {
    expect(CLP_SRC).not.toMatch(/accessibilityLabel=\{phase === "next"/);
    expect(CLP_SRC).toContain("accessibilityLabel={`Current line: ${line}`}");
  });
});

// ── UX copy fixes ────────────────────────────────────────────────────────────

describe("N443 UX copy", () => {
  it("not-found screen says 'Open my library' not 'Back to the library'", () => {
    expect(DETAIL_SRC).toContain("Open my library");
    expect(DETAIL_SRC).not.toContain("Back to the library");
  });

  it("recording-in-progress copy mentions navigating away", () => {
    expect(DETAIL_SRC).toContain("you can navigate away");
  });

  it("doneMessage nudges the user to play", () => {
    expect(MODEL_SRC).toContain("tap Play");
  });

  it("script scroll has no maxHeight cap", () => {
    expect(DETAIL_SRC).not.toMatch(/scriptScroll:.*maxHeight/);
  });
});
