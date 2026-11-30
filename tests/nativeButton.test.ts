// Tests that the shared Button in native/src/ui/Button.tsx accepts
// a `small` prop. The compile check (npx tsc --noEmit) is the type-level
// gate; this runtime test verifies the prop is handled without throwing.

import { describe, expect, it, vi } from "vitest";

// Stub react-native so the component module can be imported without
// Rolldown trying to parse react-native's Flow-typed sources.
vi.mock("react-native", () => {
  const mk = () => null;
  return {
    Pressable: (p: unknown) => ({ $$typeof: Symbol.for("react.element"), type: "Pressable", props: p }),
    Text: (p: unknown) => ({ $$typeof: Symbol.for("react.element"), type: "Text", props: p }),
    StyleSheet: { create: (s: Record<string, unknown>) => s },
  };
  void mk;
});

describe("Button — small prop", () => {
  it("component module loads without error after adding small prop", async () => {
    const mod = await import("@/native/src/ui/Button");
    expect(typeof mod.Button).toBe("function");
  });

  it("Button accepts small=true without throwing", async () => {
    const { Button } = await import("@/native/src/ui/Button");
    expect(() => Button({ label: "Copy", onPress: () => {}, small: true })).not.toThrow();
  });

  it("Button accepts small=false (standard variant) without throwing", async () => {
    const { Button } = await import("@/native/src/ui/Button");
    expect(() => Button({ label: "Record", onPress: () => {}, small: false })).not.toThrow();
  });

  it("Button works without small prop (backward-compat)", async () => {
    const { Button } = await import("@/native/src/ui/Button");
    expect(() => Button({ label: "Edit", onPress: () => {} })).not.toThrow();
  });
});
