// Regression tests for #384 and #704 lovability fixes:
//   RT-1: "This recording is not on this device." is followed by a "Record it now" action.
//   RT-2: DeliverySection shows "Loading voices…" when voices have not loaded, not "No voices match".
//   RT-4: VoiceSection mirrors the same three-state loading/error/empty pattern.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));

// ---- RT-1: no-audio state has "Record it now" (#384) ----------------------

describe("#384: no-audio state offers Record it now", () => {
  const src = readFileSync(join(root, "native/app/(tabs)/library/[id].tsx"), "utf8");

  it("the no-audio-message testID is inside a no-audio-cta container", () => {
    expect(src).toContain('testID="no-audio-cta"');
    expect(src).toContain('testID="no-audio-message"');
  });

  it('"Record it now" button exists in the no-audio block', () => {
    // Anchor on the closing tag of no-audio-cta itself (assumed flat: no nested Views).
    // The guard below enforces that assumption — if nested Views are added, update the anchor.
    const ctaStart = src.indexOf('testID="no-audio-cta"');
    expect(ctaStart).toBeGreaterThan(-1);
    const blockEnd = src.indexOf("</View>", ctaStart);
    const block = src.slice(ctaStart, blockEnd);
    expect(block).not.toContain("<View"); // flat-structure guard: a hit means the boundary is wrong
    expect(block).toContain('"Record it now"');
  });

  it('"Record it now" switches to the voice tab', () => {
    const ctaStart = src.indexOf('testID="no-audio-cta"');
    const blockEnd = src.indexOf("</View>", ctaStart);
    const block = src.slice(ctaStart, blockEnd);
    expect(block).not.toContain("<View"); // flat-structure guard: a hit means the boundary is wrong
    expect(block).toContain('setSelectedTab("voice")');
  });
});

// ---- RT-2: loading voices state (#704) ------------------------------------

describe("#704: DeliverySection shows loading state before voices arrive", () => {
  const src = readFileSync(join(root, "native/src/ui/DeliverySection.tsx"), "utf8");

  it('shows "Loading voices…" when voicesReady is false and list is empty', () => {
    expect(src).toContain("Loading voices");
    expect(src).toContain('testID="voices-loading"');
  });

  it("checks voicesReady before falling through to the empty-filter message", () => {
    // The loading branch must come before the "No voices match" branch.
    const loadingIdx = src.indexOf("Loading voices");
    const noMatchIdx = src.indexOf("No voices match");
    expect(loadingIdx).toBeGreaterThan(-1);
    expect(noMatchIdx).toBeGreaterThan(-1);
    expect(loadingIdx).toBeLessThan(noMatchIdx);
  });

  it("destructures ready from useVoices", () => {
    expect(src).toMatch(/\bready:\s*voicesReady\b/);
  });

  it("the loading guard uses voicesReady", () => {
    expect(src).toContain("voicesReady");
  });

  it("destructures error from useVoices as voicesError", () => {
    expect(src).toMatch(/\berror:\s*voicesError\b/);
  });

  it("the loading guard also gates on !voicesError so a failed fetch exits the spinner", () => {
    expect(src).toContain("!voicesError");
  });

  it("shows a dedicated error message when voicesError is true, not the misleading filter message", () => {
    expect(src).toContain('testID="voices-error"');
    // Error branch must appear before "No voices match" so the filter fallback
    // is never shown when the fetch itself failed.
    const errorIdx = src.indexOf('testID="voices-error"');
    const noMatchIdx = src.indexOf("No voices match");
    expect(errorIdx).toBeGreaterThan(-1);
    expect(noMatchIdx).toBeGreaterThan(-1);
    expect(errorIdx).toBeLessThan(noMatchIdx);
  });
});

// ---- RT-3: voiceList exception safety (#704) --------------------------------

describe("#704: useVoices does not swallow exceptions as silent infinite loading", () => {
  const src = readFileSync(join(root, "native/src/seams/voiceList.ts"), "utf8");

  it("wraps the async fetch body in try/catch so thrown exceptions can set error", () => {
    const tryCatchIdx = src.indexOf("try {");
    const catchIdx = src.indexOf("} catch");
    expect(tryCatchIdx).toBeGreaterThan(-1);
    expect(catchIdx).toBeGreaterThan(tryCatchIdx);
    // The catch block must set the error field (may be conditional on cached voices).
    const catchBlock = src.slice(catchIdx);
    expect(catchBlock).toContain("error:");
  });
});

// ---- RT-4: VoiceSection mirrors DeliverySection three-state pattern (#704) --

describe("#704: VoiceSection shows loading/error/empty states for useVoices()", () => {
  const src = readFileSync(join(root, "native/src/ui/VoiceSection.tsx"), "utf8");

  it("destructures ready and error from useVoices", () => {
    expect(src).toMatch(/\bready:\s*voicesReady\b/);
    expect(src).toMatch(/\berror:\s*voicesError\b/);
  });

  it('has a "Loading voices…" branch gated on !voicesReady and !voicesError', () => {
    expect(src).toContain('testID="voices-loading"');
    expect(src).toContain("Loading voices");
    expect(src).toContain("!voicesError");
  });

  it('has a dedicated voices-error branch when voicesError is true', () => {
    expect(src).toContain('testID="voices-error"');
    // Error branch must appear before "No voices match" fallback.
    const errorIdx = src.indexOf('testID="voices-error"');
    const noMatchIdx = src.indexOf("No voices match");
    expect(errorIdx).toBeGreaterThan(-1);
    expect(noMatchIdx).toBeGreaterThan(-1);
    expect(errorIdx).toBeLessThan(noMatchIdx);
  });

  it('has a voices-empty branch for the filtered-to-zero case', () => {
    expect(src).toContain('testID="voices-empty"');
    expect(src).toContain("No voices match");
  });
});
