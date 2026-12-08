// Issue 355: tapping the support-code control writes to the clipboard in one tap — no share sheet.
// Fails on main (which uses Share.share instead of Clipboard.setStringAsync).
import { beforeEach, describe, expect, it, vi } from "vitest";

const { setStringAsync, announceForAccessibility } = vi.hoisted(() => ({
  setStringAsync: vi.fn().mockResolvedValue(undefined),
  announceForAccessibility: vi.fn(),
}));

vi.mock("expo-clipboard", () => ({ setStringAsync }));
vi.mock("react-native", () => ({
  AccessibilityInfo: { announceForAccessibility },
  Pressable: (p: unknown) => p,
  Text: (p: unknown) => p,
  View: (p: unknown) => p,
  StyleSheet: { create: <T extends Record<string, unknown>>(s: T): T => s },
}));

describe("CopyCode — clipboard behavior (issue 355)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("copyCode writes the code text to the clipboard exactly once", async () => {
    const { copyCode } = await import("@/native/src/ui/CopyCode");
    const setCopied = vi.fn();
    const text = "Neville ref abc12345def67890 2026-11-30T12:00:00.000Z";
    await copyCode(text, setCopied);
    expect(setStringAsync).toHaveBeenCalledOnce();
    expect(setStringAsync).toHaveBeenCalledWith(text);
  });

  it("copyCode sets the copied state to true after the clipboard write", async () => {
    const { copyCode } = await import("@/native/src/ui/CopyCode");
    const setCopied = vi.fn();
    await copyCode("Neville ref test 2026-11-30T12:00:00.000Z", setCopied);
    expect(setCopied).toHaveBeenCalledOnce();
    expect(setCopied).toHaveBeenCalledWith(true);
  });

  it("copyCode announces 'Copied' to screen readers", async () => {
    const { copyCode } = await import("@/native/src/ui/CopyCode");
    const setCopied = vi.fn();
    await copyCode("Neville ref test 2026-11-30T12:00:00.000Z", setCopied);
    expect(announceForAccessibility).toHaveBeenCalledWith("Copied");
  });

  it("CopyCode component module exports both copyCode and CopyCode", async () => {
    const mod = await import("@/native/src/ui/CopyCode");
    expect(typeof mod.copyCode).toBe("function");
    expect(typeof mod.CopyCode).toBe("function");
  });
});
