// The chosen voice, pace and tone. Framework-free, so the repo's unit tests can run it.
// Voice id is stored and returned as-is; the server validates it on every request.
import { resolveTone, type PaceId, type ToneId } from "@/lib/delivery";
import { DEFAULT_CADENCE_STEP, DEFAULT_SPEED_STEP, resolveCadence, resolveSpeed, speedStepToPaceId, type CadenceStep, type SpeedStep } from "@/lib/voice/options";
import { FALLBACK_VOICE_ID } from "./voiceConstants";
import type { KV } from "./kv.types";

/** One-time migration: map old nv_pace → nv_speed_step + nv_cadence_step (issue #606). */
function paceMigration(pace: string): { speedStep: SpeedStep; cadenceStep: CadenceStep } {
  if (pace === "brisk") return { speedStep: "faster", cadenceStep: DEFAULT_CADENCE_STEP };
  if (pace === "very-slow") return { speedStep: "slower", cadenceStep: "long" };
  return { speedStep: "slower", cadenceStep: DEFAULT_CADENCE_STEP };
}

/** The website's keys, so a choice made there is the choice here. */
export const SETTINGS_KEYS = {
  voiceId: "nv_voice",
  pace: "nv_pace",
  tone: "nv_tone",
  speedStep: "nv_speed_step",
  cadenceStep: "nv_cadence_step",
  language: "nv_language",
  appearance: "nv_appearance",
} as const;

export type AppearanceMode = "system" | "dark" | "light";

export type Settings = { voiceId: string; pace: PaceId; tone: ToneId; speedStep: SpeedStep; cadenceStep: CadenceStep; language: string; appearance: AppearanceMode };

export function makeSettingsStore(kv: KV) {
  const listeners = new Set<() => void>();
  return {
    /** Stored choices; the default for anything missing, unknown or no longer offered. */
    async read(defaults: { language?: string } = {}): Promise<Settings> {
      const [v, p, t, sp, ca, lang, app] = await Promise.all([
        kv.get(SETTINGS_KEYS.voiceId),
        kv.get(SETTINGS_KEYS.pace),
        kv.get(SETTINGS_KEYS.tone),
        kv.get(SETTINGS_KEYS.speedStep),
        kv.get(SETTINGS_KEYS.cadenceStep),
        kv.get(SETTINGS_KEYS.language),
        kv.get(SETTINGS_KEYS.appearance),
      ]);
      // Migrate once: old nv_pace → nv_speed_step + nv_cadence_step (issue #606).
      // Each replacement key is migrated independently so a user who already set one
      // keeps their value; nv_pace is cleared once both replacements are present.
      let effectiveSp = sp;
      let effectiveCa = ca;
      // Only migrate and remove nv_pace after THIS call's own writes succeed.
      // If both step keys appear non-null they may be in-memory from a previous
      // failed write (kv.web.ts unsaved cache; kv.native.ts cache = next before
      // file write) — do not treat that as proof of durable storage.
      if (p !== null && (sp === null || ca === null)) {
        const m = paceMigration(p);
        const setWrites: Promise<boolean>[] = [];
        if (sp === null) {
          effectiveSp = m.speedStep;
          setWrites.push(kv.set(SETTINGS_KEYS.speedStep, m.speedStep));
        }
        if (ca === null) {
          effectiveCa = m.cadenceStep;
          setWrites.push(kv.set(SETTINGS_KEYS.cadenceStep, m.cadenceStep));
        }
        const writeResults = await Promise.all(setWrites);
        if (writeResults.every(Boolean)) {
          await kv.remove(SETTINGS_KEYS.pace);
        }
      }
      return {
        voiceId: v ?? FALLBACK_VOICE_ID,
        pace: speedStepToPaceId(resolveSpeed(effectiveSp).id, resolveCadence(effectiveCa).id),
        tone: resolveTone(t).id,
        speedStep: resolveSpeed(effectiveSp).id,
        cadenceStep: resolveCadence(effectiveCa).id,
        language: lang ?? defaults.language ?? "en",
        appearance: (app === "dark" || app === "light" ? app : "system") as AppearanceMode,
      };
    },
    /** Saves the given choices. False when the device refused any of them. */
    async write(patch: Partial<Settings>): Promise<boolean> {
      const keys = (Object.keys(SETTINGS_KEYS) as (keyof Settings)[]).filter((k) => patch[k] !== undefined);
      const ok = await Promise.all(keys.map((k) => kv.set(SETTINGS_KEYS[k], String(patch[k]))));
      listeners.forEach((fn) => fn());
      return ok.every(Boolean);
    },
    /** Calls `fn` after every write. Returns the unsubscribe. */
    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
}

export type SettingsStore = ReturnType<typeof makeSettingsStore>;
