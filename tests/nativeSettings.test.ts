import { describe, expect, it } from "vitest";
import { DEFAULT_PACE_ID, DEFAULT_TONE_ID } from "@/lib/delivery";
import { DEFAULT_VOICE_ID, ENABLED_VOICES } from "@/lib/voices";
import { DEFAULT_CADENCE_STEP, DEFAULT_SPEED_STEP } from "@/lib/voice/options";
import type { KV } from "@/native/src/seams/kv.types";
import { SETTINGS_KEYS, makeSettingsStore } from "@/native/src/seams/settingsCore";

function memory(seed: Record<string, string> = {}, refuse = false): KV & { data: Record<string, string> } {
  const data = { ...seed };
  return {
    data,
    get: async (k) => data[k] ?? null,
    set: async (k, v) => (refuse ? false : ((data[k] = v), true)),
    remove: async (k) => void delete data[k],
  };
}

describe("native settings store", () => {
  it("gives the website's defaults when nothing is stored", async () => {
    expect(await makeSettingsStore(memory()).read()).toEqual({ voiceId: DEFAULT_VOICE_ID, pace: DEFAULT_PACE_ID, tone: DEFAULT_TONE_ID, speedStep: DEFAULT_SPEED_STEP, cadenceStep: DEFAULT_CADENCE_STEP, language: "en", appearance: "system" });
  });

  it("uses the website's storage keys", () => {
    expect(SETTINGS_KEYS).toEqual({ voiceId: "nv_voice", pace: "nv_pace", tone: "nv_tone", speedStep: "nv_speed_step", cadenceStep: "nv_cadence_step", language: "nv_language", appearance: "nv_appearance" });
  });

  it("reads back what was written and tells subscribers", async () => {
    const kv = memory();
    const store = makeSettingsStore(kv);
    let calls = 0;
    const off = store.subscribe(() => calls++);
    const voice = ENABLED_VOICES.find((v) => v.generate && v.id !== DEFAULT_VOICE_ID)!;
    // Write speedStep directly (the new UI path) rather than pace.
    expect(await store.write({ voiceId: voice.id, speedStep: "slower", tone: "sleep" })).toBe(true);
    expect(await store.read()).toEqual({ voiceId: voice.id, pace: DEFAULT_PACE_ID, tone: "sleep", speedStep: "slower", cadenceStep: DEFAULT_CADENCE_STEP, language: "en", appearance: "system" });
    expect(kv.data).toEqual({ nv_voice: voice.id, nv_speed_step: "slower", nv_tone: "sleep" });
    off();
    await store.write({ speedStep: "normal" });
    expect(calls).toBe(1);
  });

  it("returns the stored voice id as-is (server validates); falls back for unknown pace/tone", async () => {
    // The settings store no longer validates voice ids against the bundled list —
    // the server validates on every request and falls back to its own default.
    const sampleOnly = ENABLED_VOICES.find((v) => !v.generate);
    const storedId = sampleOnly?.id ?? "gone";
    const store = makeSettingsStore(memory({ nv_voice: storedId, nv_pace: "warp", nv_tone: "angry" }));
    expect(await store.read()).toEqual({ voiceId: storedId, pace: DEFAULT_PACE_ID, tone: DEFAULT_TONE_ID, speedStep: DEFAULT_SPEED_STEP, cadenceStep: DEFAULT_CADENCE_STEP, language: "en", appearance: "system" });
  });

  it("reports a device that refuses storage", async () => {
    expect(await makeSettingsStore(memory({}, true)).write({ tone: "soft" })).toBe(false);
  });
});
