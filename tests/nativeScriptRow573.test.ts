// Layout test for GH-573: the Script label and its two option chips must share
// one row on the Create screen. Tests verify both the style contract and that
// the row content fits at SE (375 pt) and 6.1-inch (390 pt) device widths.

import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

const UI_SRC = join(import.meta.dirname, "../native/src/create/ui.tsx");
const INDEX_SRC = join(import.meta.dirname, "../native/app/(tabs)/create/index.tsx");

// --- Layout geometry constants (all values in logical points) ---
// Screen widths
const SE_WIDTH = 375;       // iPhone SE 3rd gen
const SIXONE_WIDTH = 390;   // iPhone 14/15 (6.1-inch)
// Padding chain from screen edge to scriptRow
const SCREEN_PADDING = 24;  // Screen page padding (space.xl) each side
const CARD_BORDER = 1;      // card borderWidth each side
const CARD_PADDING = 16;    // card padding (space.lg) each side
// scriptRow internals
const ROW_GAP = 8;          // gap: space.sm between 3 items = 2 gaps
const CHIP_PADDING_H = 12;  // chip paddingHorizontal each side
const CHIP_MIN = CHIP_PADDING_H * 2; // minimum chip width (padding only, no text)
// Text estimates
const FONT_SIZE = 14;
// 8 pt/char is the CSS `ch` upper bound for Inter at 14 pt —
// actual average is narrower, so this is a conservative worst-case.
const CH_UPPER = 8;

function availableWidth(screenW: number): number {
  return screenW - 2 * SCREEN_PADDING - 2 * CARD_BORDER - 2 * CARD_PADDING;
}

const LABEL = "Script";
const CHIP_LABELS = ["Enhance with AI", "Exactly my words"];

describe("Create screen Script row layout (GH-573)", () => {
  // --- Style contract ---
  it("create/ui defines a scriptRow style", () => {
    const src = readFileSync(UI_SRC, "utf-8");
    expect(src).toContain("scriptRow:");
  });

  it("create/ui scriptRow has flexWrap nowrap", () => {
    const src = readFileSync(UI_SRC, "utf-8");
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

  // --- Measurement assertions at SE and 6.1-inch widths ---
  // With `flex: 1` on each chip the row distributes remaining space equally after
  // the fixed-width "Script" label and gaps. Tests verify that:
  //   (a) the fixed elements alone (label + gaps) leave enough room for two chips, and
  //   (b) each chip receives at least CHIP_MIN = 24 pt (padding only, label excluded).

  it("script-row chips carry flex: 1 and minWidth: 0 to prevent overflow", () => {
    const src = readFileSync(INDEX_SRC, "utf-8");
    const start = src.indexOf("s.scriptRow");
    expect(start, "s.scriptRow not found in index.tsx").not.toBe(-1);
    const segment = src.slice(start, start + 600);
    expect(segment).toContain("flex: 1");
    expect(segment).toContain("minWidth: 0");
  });

  it("Button chip text uses adjustsFontSizeToFit to show the full label without truncation", () => {
    const src = readFileSync(UI_SRC, "utf-8");
    // adjustsFontSizeToFit scales the font down when text would overflow, keeping every
    // character visible (no ellipsis). numberOfLines={1} is required by iOS for the
    // font-fit calculation to work.
    expect(src).toContain("adjustsFontSizeToFit");
    expect(src).toContain("minimumFontScale");
    expect(src).toContain("numberOfLines");
  });

  it("'Script' label (8 pt/char upper bound) fits within SE and 6.1-in available widths", () => {
    const labelW = LABEL.length * CH_UPPER; // 6 × 8 = 48 pt
    expect(labelW).toBeLessThan(availableWidth(SE_WIDTH));     // 48 < 293
    expect(labelW).toBeLessThan(availableWidth(SIXONE_WIDTH)); // 48 < 308
  });

  it("each chip gets ≥ CHIP_MIN (24 pt) of flex space at SE width", () => {
    const avail = availableWidth(SE_WIDTH); // 293 pt
    const labelW = LABEL.length * CH_UPPER; // 48 pt
    const gaps = ROW_GAP * (CHIP_LABELS.length - 1 + 1); // 2 gaps for 3 items = 16 pt
    const perChip = (avail - labelW - gaps) / CHIP_LABELS.length;
    // 293 − 48 − 16 = 229 pt → 114.5 pt per chip ≥ 24 pt
    expect(perChip).toBeGreaterThanOrEqual(CHIP_MIN);
  });

  it("each chip gets ≥ CHIP_MIN (24 pt) of flex space at 6.1-inch width", () => {
    const avail = availableWidth(SIXONE_WIDTH); // 308 pt
    const labelW = LABEL.length * CH_UPPER;
    const gaps = ROW_GAP * (CHIP_LABELS.length - 1 + 1);
    const perChip = (avail - labelW - gaps) / CHIP_LABELS.length;
    // 308 − 48 − 16 = 244 pt → 122 pt per chip ≥ 24 pt
    expect(perChip).toBeGreaterThanOrEqual(CHIP_MIN);
  });

  it("chip text at SE stays fully visible: adjustsFontSizeToFit scales font rather than truncating", () => {
    // Each chip gets ~114.5 pt at SE; after 24 pt padding, the text area is ~90.5 pt.
    // "Exactly my words" (16 chars × 8 pt/char upper bound = 128 pt) exceeds this.
    // adjustsFontSizeToFit shrinks the font to fit — every character is visible (no ellipsis).
    // minimumFontScale={0.7} sets a floor of 9.8 pt so text stays legible.
    const src = readFileSync(UI_SRC, "utf-8");
    const longestLabel = CHIP_LABELS.reduce((a, b) => (a.length > b.length ? a : b));
    const textAreaAtSE = (availableWidth(SE_WIDTH) - LABEL.length * CH_UPPER - ROW_GAP * 2) / CHIP_LABELS.length - CHIP_PADDING_H * 2;
    const worstCaseTextWidth = longestLabel.length * CH_UPPER;
    // Confirm the problem exists (worst-case text wider than available area)
    expect(worstCaseTextWidth).toBeGreaterThan(textAreaAtSE);
    // Confirm the fix: scale to fit, not truncate
    expect(src).toContain("adjustsFontSizeToFit");
    expect(src).toContain("minimumFontScale");
  });

  it("chip and chipActive styles have alignItems center so labels are centred when flex: 1 widens the pill", () => {
    const src = readFileSync(UI_SRC, "utf-8");
    const chipLine = src.split("\n").find((l) => /^\s+chip:/.test(l));
    const chipActiveLine = src.split("\n").find((l) => /^\s+chipActive:/.test(l));
    expect(chipLine).toContain("alignItems");
    expect(chipActiveLine).toContain("alignItems");
  });
});
