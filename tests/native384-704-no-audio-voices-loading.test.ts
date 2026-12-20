// Regression tests for #384 and #704 lovability fixes:
//   RT-1: "This recording is not on this device." is followed by a "Record it now" action.
//   RT-2: DeliverySection shows "Loading voices…" when voices have not loaded, not "No voices match".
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
    // Find the no-audio-cta block; skip past the first </View> (possible inner
    // wrapper) to anchor on the outer closing tag.
    const ctaStart = src.indexOf('testID="no-audio-cta"');
    expect(ctaStart).toBeGreaterThan(-1);
    const firstClose = src.indexOf("</View>", ctaStart);
    const blockEnd = src.indexOf("</View>", firstClose + 1);
    const block = src.slice(ctaStart, blockEnd);
    expect(block).toContain('"Record it now"');
  });

  it('"Record it now" switches to the voice tab', () => {
    const ctaStart = src.indexOf('testID="no-audio-cta"');
    const firstClose = src.indexOf("</View>", ctaStart);
    const blockEnd = src.indexOf("</View>", firstClose + 1);
    const block = src.slice(ctaStart, blockEnd);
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

  it("wraps the async fetch body in try/catch so thrown exceptions set error=true", () => {
    // The void-ed async IIFE must have a catch block that calls setState with error:true,
    // so a thrown network error or unexpected rejection resolves the loading state.
    const tryCatchIdx = src.indexOf("try {");
    const catchIdx = src.indexOf("} catch");
    expect(tryCatchIdx).toBeGreaterThan(-1);
    expect(catchIdx).toBeGreaterThan(tryCatchIdx);
    // The catch block must transition to the error state.
    const catchBlock = src.slice(catchIdx);
    expect(catchBlock).toMatch(/error:\s*true/);
  });
});
