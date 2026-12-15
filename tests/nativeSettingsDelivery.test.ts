// Tests for issue #606: Settings and Create share one set of delivery controls.
import { describe, expect, it } from "vitest";
import { DEFAULT_CADENCE_STEP, DEFAULT_SPEED_STEP } from "@/lib/voice/options";
import { MODES } from "@/lib/modes";
import type { KV } from "@/native/src/seams/kv.types";
import { makeSettingsStore, SETTINGS_KEYS } from "@/native/src/seams/settingsCore";

function memory(seed: Record<string, string> = {}): KV & { data: Record<string, string> } {
  const data = { ...seed };
  return {
    data,
    get: async (k) => data[k] ?? null,
    set: async (k, v) => ((data[k] = v), true),
    remove: async (k) => void delete data[k],
  };
}

describe("Settings and Create share nv_speed_step / nv_cadence_step (#606)", () => {
  it("a Settings write to speedStep is what Create reads back", async () => {
    const kv = memory();
    const store = makeSettingsStore(kv);
    await store.write({ speedStep: "faster", cadenceStep: "short" });
    const read = await store.read();
    expect(read.speedStep).toBe("faster");
    expect(read.cadenceStep).toBe("short");
    expect(kv.data[SETTINGS_KEYS.speedStep]).toBe("faster");
    expect(kv.data[SETTINGS_KEYS.cadenceStep]).toBe("short");
  });

  it("every mode has speedStep and cadenceStep that the server uses", () => {
    for (const m of MODES) {
      // speedStep and cadenceStep must be valid option ids (not undefined/null).
      expect(["slower", "normal", "faster"]).toContain(m.speedStep);
      expect(["short", "natural", "long"]).toContain(m.cadenceStep);
    }
    // Active is fast + short; Sleep is slow + long.
    const active = MODES.find((m) => m.id === "active")!;
    const sleep = MODES.find((m) => m.id === "sleep")!;
    expect(active.speedStep).toBe("faster");
    expect(active.cadenceStep).toBe("short");
    expect(sleep.speedStep).toBe("slower");
    expect(sleep.cadenceStep).toBe("long");
  });

  it("migrates old nv_pace to nv_speed_step + nv_cadence_step once and clears nv_pace", async () => {
    const cases: Array<{ pace: string; wantSpeed: string; wantCadence: string }> = [
      { pace: "brisk",     wantSpeed: "faster",  wantCadence: DEFAULT_CADENCE_STEP },
      { pace: "slow",      wantSpeed: "slower",  wantCadence: DEFAULT_CADENCE_STEP },
      { pace: "very-slow", wantSpeed: "slower",  wantCadence: "long" },
    ];
    for (const { pace, wantSpeed, wantCadence } of cases) {
      const kv = memory({ [SETTINGS_KEYS.pace]: pace });
      const store = makeSettingsStore(kv);
      const result = await store.read();
      expect(result.speedStep).toBe(wantSpeed);
      expect(result.cadenceStep).toBe(wantCadence);
      // Migration writes the new keys and removes the old one.
      expect(kv.data[SETTINGS_KEYS.speedStep]).toBe(wantSpeed);
      expect(kv.data[SETTINGS_KEYS.cadenceStep]).toBe(wantCadence);
      expect(kv.data[SETTINGS_KEYS.pace]).toBeUndefined();
      // Second read does not re-migrate (both new keys are now set).
      kv.data[SETTINGS_KEYS.pace] = "brisk"; // simulate stale write
      const second = await store.read();
      expect(second.speedStep).toBe(wantSpeed); // unchanged
    }
  });

  it("migrates cadence even when speed is already set (mixed state)", async () => {
    // User set nv_speed_step manually in Create but still has legacy nv_pace; cadence was never set.
    const kv = memory({ [SETTINGS_KEYS.pace]: "very-slow", [SETTINGS_KEYS.speedStep]: "faster" });
    const store = makeSettingsStore(kv);
    const result = await store.read();
    expect(result.speedStep).toBe("faster");  // existing speed preserved
    expect(result.cadenceStep).toBe("long");  // migrated from very-slow
    expect(kv.data[SETTINGS_KEYS.pace]).toBeUndefined();
  });

  it("does not overwrite a cadence the user already set when migrating speed", async () => {
    // User picked "short" in Create, still has legacy nv_pace but speed was never set.
    const kv = memory({ [SETTINGS_KEYS.pace]: "very-slow", [SETTINGS_KEYS.cadenceStep]: "short" });
    const store = makeSettingsStore(kv);
    const result = await store.read();
    expect(result.speedStep).toBe("slower");  // migrated from very-slow
    expect(result.cadenceStep).toBe("short"); // existing cadence preserved
    expect(kv.data[SETTINGS_KEYS.pace]).toBeUndefined();
  });

  it("retains nv_pace when a replacement write fails (storage full)", async () => {
    const data: Record<string, string> = { [SETTINGS_KEYS.pace]: "brisk" };
    const failingKv: KV = {
      get: async (k) => data[k] ?? null,
      set: async (_k, _v) => false, // simulate storage failure
      remove: async (k) => void delete data[k],
    };
    const store = makeSettingsStore(failingKv);
    await store.read();
    expect(data[SETTINGS_KEYS.pace]).toBe("brisk"); // legacy key must survive a failed write
  });

  it("retains nv_pace across two reads when writes are cached but fail durably (like kv.web/kv.native)", async () => {
    // Simulates real KV: set() caches in memory but returns false (file/storage write failed).
    // On the second read() the step keys appear non-null from the in-memory cache;
    // nv_pace must NOT be removed until a write actually succeeds.
    const durable: Record<string, string> = { [SETTINGS_KEYS.pace]: "brisk" };
    const cache: Record<string, string> = { ...durable };
    const cachingFailKv: KV = {
      get: async (k) => cache[k] ?? null,
      set: async (k, v) => { cache[k] = v; return false; }, // in-memory only, durable write fails
      remove: async (k) => { delete cache[k]; delete durable[k]; },
    };
    const store = makeSettingsStore(cachingFailKv);
    await store.read(); // first read: writes cached but fail; nv_pace kept
    await store.read(); // second read: sees cached step keys — must NOT remove nv_pace
    expect(durable[SETTINGS_KEYS.pace]).toBe("brisk");
  });
});
