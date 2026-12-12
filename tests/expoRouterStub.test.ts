/**
 * P1c — expo-router stub must not throw on call.
 *
 * Before fix: every stub export threw "expo-router is not available in node tests".
 * Tests that mocked the actual package path (../native/node_modules/expo-router/...)
 * instead of the alias ("expo-router") would not intercept the stub, so any component
 * calling useRouter() during render crashed those tests.
 */

import { describe, expect, it } from "vitest";
import { useRouter, router, useLocalSearchParams, useSegments, usePathname, useFocusEffect } from "./stubs/expo-router";

describe("expo-router stub — safe no-ops for node test runs", () => {
  it("useRouter() returns a router with callable push/replace/back without throwing", () => {
    expect(() => useRouter()).not.toThrow();
    const r = useRouter();
    expect(typeof r.push).toBe("function");
    expect(typeof r.replace).toBe("function");
    expect(typeof r.back).toBe("function");
    expect(() => r.push("/any")).not.toThrow();
  });

  it("module-level router is a usable object", () => {
    expect(router).toBeDefined();
    expect(typeof router.push).toBe("function");
    expect(() => router.navigate("/")).not.toThrow();
  });

  it("hook stubs return safe empty values", () => {
    expect(useLocalSearchParams()).toEqual({});
    expect(useSegments()).toEqual([]);
    expect(usePathname()).toBe("/");
    expect(() => useFocusEffect(() => {})).not.toThrow();
  });
});
