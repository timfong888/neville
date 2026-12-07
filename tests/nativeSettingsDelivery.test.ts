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
      // Second read does not re-migrate (nv_speed_step is now set).
      kv.data[SETTINGS_KEYS.pace] = "brisk"; // simulate stale write
      const second = await store.read();
      expect(second.speedStep).toBe(wantSpeed); // unchanged
    }
  });
});
