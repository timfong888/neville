// Regression guard for issue #436 (order not committed on release) and #526 (reorder replaced with
// react-native-sortables). The PanResponder-based implementation is gone; this file now guards
// the structural properties of the new implementation.
//
// AT-5: structural — LibraryRow accepts dragHandle prop (not PanResponder callbacks).
// AT-6: structural — library/index.tsx uses react-native-sortables, not PanResponder.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DragHandle } from "@/native/src/ui/DragHandle";

describe("AT-436/526: structural regression guard", () => {
  it("AT-5: DragHandle is importable and LibraryRow accepts dragHandle prop (not PanResponder)", () => {
    expect(typeof DragHandle).toBe("function");

    const src = readFileSync(
      fileURLToPath(new URL("../native/src/ui/LibraryRow.tsx", import.meta.url)),
      "utf-8",
    );

    // Guard: dragHandle ReactNode slot exists in LibraryRow.
    expect(src).toContain("dragHandle");

    // Guard: PanResponder is gone from LibraryRow.
    expect(src).not.toContain("PanResponder");

    // Guard: no onDragGrant/onDragMove/onDragRelease callbacks (old hand-built API).
    expect(src).not.toContain("onDragGrant");
    expect(src).not.toContain("onDragRelease");
  });

  it("AT-6: library/index.tsx imports react-native-sortables and uses onDragEnd (not PanResponder)", () => {
    const src = readFileSync(
      fileURLToPath(new URL("../native/app/(tabs)/library/index.tsx", import.meta.url)),
      "utf-8",
    );

    // Guard: Sortable is imported.
    expect(src).toContain("react-native-sortables");

    // Guard: onDragEnd callback present.
    expect(src).toContain("onDragEnd");

    // Guard: no PanResponder in the library screen.
    expect(src).not.toContain("PanResponder");
  });
});
