// Tests for issue #606: web deliveryStore migrates nv_pace → nv_speed_step + nv_cadence_step.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_CADENCE_STEP } from "@/lib/voice/options";
import { CADENCE_STEP_KEY, PACE_STORAGE_KEY, SPEED_STEP_KEY, readCadenceStepChoice, readPaceChoice, readSpeedStepChoice } from "@/lib/deliveryStore";

let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  };
});
afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
});

describe("web pace migration (issue #606)", () => {
  it("migrates nv_pace=very-slow to slower/long and removes nv_pace", () => {
    store.set(PACE_STORAGE_KEY, "very-slow");
    expect(readSpeedStepChoice()).toBe("slower");
    expect(readCadenceStepChoice()).toBe("long");
    expect(store.has(PACE_STORAGE_KEY)).toBe(false);
  });

  it("migrates nv_pace=brisk to faster/natural and removes nv_pace", () => {
    store.set(PACE_STORAGE_KEY, "brisk");
    expect(readSpeedStepChoice()).toBe("faster");
    expect(readCadenceStepChoice()).toBe(DEFAULT_CADENCE_STEP);
    expect(store.has(PACE_STORAGE_KEY)).toBe(false);
  });

  it("does not overwrite an existing cadence when migrating speed", () => {
    store.set(PACE_STORAGE_KEY, "very-slow");
    store.set(CADENCE_STEP_KEY, "short");
    expect(readSpeedStepChoice()).toBe("slower");
    expect(readCadenceStepChoice()).toBe("short"); // existing cadence preserved
    expect(store.has(PACE_STORAGE_KEY)).toBe(false);
  });

  it("does not overwrite an existing speed when migrating cadence", () => {
    store.set(PACE_STORAGE_KEY, "brisk");
    store.set(SPEED_STEP_KEY, "slower");
    expect(readSpeedStepChoice()).toBe("slower"); // existing speed preserved
    expect(readCadenceStepChoice()).toBe(DEFAULT_CADENCE_STEP); // migrated from brisk
    expect(store.has(PACE_STORAGE_KEY)).toBe(false);
  });

  it("readPaceChoice derives from speed + cadence steps (not stored nv_pace)", () => {
    store.set(SPEED_STEP_KEY, "faster");
    expect(readPaceChoice()).toBe("brisk");
    store.set(SPEED_STEP_KEY, "slower"); // natural cadence (default) → slow
    expect(readPaceChoice()).toBe("slow");
    store.set(SPEED_STEP_KEY, "normal");
    expect(readPaceChoice()).toBe("slow");
  });

  it("Sleep-mode steps (slower + long) resolve to very-slow pace", () => {
    store.set(SPEED_STEP_KEY, "slower");
    store.set(CADENCE_STEP_KEY, "long");
    expect(readSpeedStepChoice()).toBe("slower");
    expect(readPaceChoice()).toBe("very-slow");
  });

  it("nv_pace=slow migrates to pace=slow (slower + natural cadence)", () => {
    store.set(PACE_STORAGE_KEY, "slow");
    expect(readPaceChoice()).toBe("slow");
  });

  it("nv_pace=very-slow migrates to pace=very-slow (slower + long cadence)", () => {
    store.set(PACE_STORAGE_KEY, "very-slow");
    expect(readPaceChoice()).toBe("very-slow");
  });

  it("retains nv_pace when a replacement write fails (storage full)", () => {
    store.set(PACE_STORAGE_KEY, "brisk");
    // Simulate a full localStorage: setItem throws but removeItem still works.
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (_k: string, _v: string) => { throw new DOMException("QuotaExceededError"); },
        removeItem: (k: string) => void store.delete(k),
      },
    };
    readSpeedStepChoice(); // triggers migration attempt
    expect(store.has(PACE_STORAGE_KEY)).toBe(true); // legacy key must survive a failed write
  });

  it("retains nv_pace across two reads when writes are cached but fail durably (like kv.web.ts)", () => {
    // Simulates kv.web.ts: setItem stores in memory (via the cache Map) but throws for
    // durable persistence. After the first read the step keys are in cache; on the second
    // read they appear non-null — nv_pace must NOT be removed until a write actually lands.
    const durable = new Map<string, string>([[PACE_STORAGE_KEY, "brisk"]]);
    const cache = new Map<string, string>([...durable]);
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => cache.get(k) ?? null,
        setItem: (k: string, v: string) => { cache.set(k, v); throw new DOMException("QuotaExceededError"); },
        removeItem: (k: string) => { cache.delete(k); durable.delete(k); },
      },
    };
    readSpeedStepChoice(); // first read: step keys cached but throws → not removed
    readSpeedStepChoice(); // second read: sees cached step keys — must NOT remove nv_pace
    expect(durable.has(PACE_STORAGE_KEY)).toBe(true);
  });
});
