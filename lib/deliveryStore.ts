// Browser-only: where the web app keeps the chosen pace, tone, speed step and cadence step.
// A native app would keep the same ids in its own storage. The ids are checked against the
// presets in lib/delivery.ts and lib/voice/options.ts, both here and again on the server.
import { resolveTone, type PaceId, type ToneId } from "@/lib/delivery";
import { DEFAULT_CADENCE_STEP, resolveCadence, resolveSpeed, speedStepToPaceId, type CadenceStep, type SpeedStep } from "@/lib/voice/options";

export const PACE_STORAGE_KEY = "nv_pace";
export const TONE_STORAGE_KEY = "nv_tone";
export const SPEED_STEP_KEY = "nv_speed_step";
export const CADENCE_STEP_KEY = "nv_cadence_step";

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, id: string): boolean {
  try {
    window.localStorage.setItem(key, id);
    return true;
  } catch {
    return false;
  }
}

/** One-time migration: map old nv_pace → nv_speed_step + nv_cadence_step (issue #606). */
function migratePaceToSteps(): void {
  const pace = read(PACE_STORAGE_KEY);
  if (pace === null) return;
  const writes: boolean[] = [];
  if (read(SPEED_STEP_KEY) === null) writes.push(write(SPEED_STEP_KEY, pace === "brisk" ? "faster" : "slower"));
  if (read(CADENCE_STEP_KEY) === null) writes.push(write(CADENCE_STEP_KEY, pace === "very-slow" ? "long" : DEFAULT_CADENCE_STEP));
  // Only remove the legacy key once THIS call's own writes all succeeded.
  // An empty writes array means both keys appeared non-null, which may be from
  // an in-memory cache after a previous failed write — do not treat that as proof.
  if (writes.length > 0 && writes.every(Boolean)) {
    try { window.localStorage.removeItem(PACE_STORAGE_KEY); } catch {}
  }
}

export const readSpeedStepChoice = (): SpeedStep => {
  migratePaceToSteps();
  return resolveSpeed(read(SPEED_STEP_KEY)).id;
};
export const readCadenceStepChoice = (): CadenceStep => {
  migratePaceToSteps();
  return resolveCadence(read(CADENCE_STEP_KEY)).id;
};
/** Derives pace from both speed and cadence steps (slower+long → very-slow; else slow or brisk). */
export const readPaceChoice = (): PaceId => speedStepToPaceId(readSpeedStepChoice(), readCadenceStepChoice());
export const readToneChoice = (): ToneId => resolveTone(read(TONE_STORAGE_KEY)).id;

/** Each returns false when the device refuses storage (private mode). */
export const writePaceChoice = (id: PaceId): boolean => write(PACE_STORAGE_KEY, id);
export const writeToneChoice = (id: ToneId): boolean => write(TONE_STORAGE_KEY, id);
export const writeSpeedStepChoice = (id: SpeedStep): boolean => write(SPEED_STEP_KEY, id);
export const writeCadenceStepChoice = (id: CadenceStep): boolean => write(CADENCE_STEP_KEY, id);
