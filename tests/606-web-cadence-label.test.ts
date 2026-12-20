// Regression test for issue #606: web Create must label the cadence section
// "Pauses" to match Settings and the native DeliverySection.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "..");

describe("delivery label consistency (#606)", () => {
  it("web Create page uses 'Pauses' not 'Cadence' for the cadence section", () => {
    const src = readFileSync(resolve(root, "app/page.tsx"), "utf8");
    const cadenceHeaders = [...src.matchAll(/small muted">Cadence[:<]/g)];
    const pauseHeaders = [...src.matchAll(/small muted">Pauses[:<]/g)];
    expect(cadenceHeaders).toHaveLength(0);
    expect(pauseHeaders.length).toBeGreaterThanOrEqual(2);
  });

  it("web Settings DeliveryPicker uses 'Pauses' for the cadence legend", () => {
    const src = readFileSync(resolve(root, "app/settings/DeliveryPicker.tsx"), "utf8");
    expect(src).toContain('>Pauses<');
    expect(src).not.toMatch(/>Cadence</);
  });
});
