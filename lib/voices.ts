// Framework-free: no Next, React or browser APIs, so a native app can import it.
// The voices people can choose in Settings. The list and the default live in
// config/voices.json so they can change without touching code. A mistake in
// that file fails the build here, before it can reach the live site.

import config from "@/config/voices.json";

export type Tier = "free" | "cheap" | "low" | "mid" | "premium";

export type Voice = {
  /** Stable id stored on the device. Do not reuse an id for a different voice. */
  id: string;
  provider: string;
  /** OpenRouter model id. */
  model: string;
  /** The voice name the model expects. Empty means the model's own default voice. */
  voice: string;
  /** Name shown to people. */
  name: string;
  /** One or two words on how it sounds. May be empty. */
  label: string;
  /** A short plain description for pickers, e.g. "Warm female voice". Optional. */
  desc?: string;
  /** A pre-made clip under /public. Playing it costs nothing. */
  sample: string;
  /** Only enabled voices are offered or accepted. */
  enabled: boolean;
  /** May new audio be recorded in this voice? False means sample only. */
  generate: boolean;
  /**
   * Record the whole script in one request, with pauses written into the text
   * (#76). Only for models that honour inline pauses and a style instruction.
   */
  atomic?: boolean;
  tier: Tier;
  /**
   * The audio format the model returns. "pcm" voices are recorded line by line
   * and stitched with real silence so pauses work (#289). Absent means mp3.
   */
  format?: "pcm" | "mp3";
  /**
   * Whether the model slows down when asked via the speed field. Measured in
   * #289: Orpheus accepts the field but ignores it; Gemini honours it (#19).
   * Absent means untested.
   */
  paceSupport?: "honours" | "ignores" | "untested";
  /** Voice gender, curated. Absent when not characterised. */
  gender?: "male" | "female";
  /** Pitch category, curated. Absent when not characterised. */
  pitch?: "Low" | "Medium" | "High";
  /** BCP 47 language tag for the voice's native language (e.g. "en").
   * Absent for model-default voices that accept any input language. */
  language?: string;
};

const TIERS: Tier[] = ["free", "cheap", "low", "mid", "premium"];

function load(): { all: Voice[]; defaultId: string } {
  const all = config.voices as Voice[];
  const ids = new Set<string>();
  for (const v of all) {
    // These two may be empty, but must be present.
    for (const k of ["voice", "label"] as const) {
      if (typeof v[k] !== "string") throw new Error(`config/voices.json: "${v.id}" needs "${k}" (it may be "").`);
    }
    for (const k of ["id", "provider", "model", "name", "sample"] as const) {
      if (typeof v[k] !== "string" || !v[k]) throw new Error(`config/voices.json: "${v.id}" is missing "${k}".`);
    }
    for (const k of ["enabled", "generate"] as const) {
      if (typeof v[k] !== "boolean") throw new Error(`config/voices.json: "${v.id}" needs "${k}": true or false.`);
    }
    if (v.desc !== undefined && (typeof v.desc !== "string" || !v.desc)) {
      throw new Error(`config/voices.json: "${v.id}" has an empty or invalid "desc".`);
    }
    if (v.atomic !== undefined && typeof v.atomic !== "boolean") throw new Error(`config/voices.json: "${v.id}" has "atomic" that is not true or false.`);
    if (v.format !== undefined && v.format !== "pcm" && v.format !== "mp3") throw new Error(`config/voices.json: "${v.id}" has invalid "format"; use "pcm" or "mp3".`);
    if (v.paceSupport !== undefined && !["honours", "ignores", "untested"].includes(v.paceSupport)) throw new Error(`config/voices.json: "${v.id}" has invalid "paceSupport"; use "honours", "ignores", or "untested".`);
    if (v.gender !== undefined && !["male", "female"].includes(v.gender)) throw new Error(`config/voices.json: "${v.id}" has invalid "gender"; use "male" or "female".`);
    if (v.pitch !== undefined && !["Low", "Medium", "High"].includes(v.pitch)) throw new Error(`config/voices.json: "${v.id}" has invalid "pitch"; use "Low", "Medium", or "High".`);
    if (v.language !== undefined && (typeof v.language !== "string" || !v.language)) throw new Error(`config/voices.json: "${v.id}" has invalid "language"; use a BCP 47 tag, e.g. "en".`);
    if (v.generate && !v.enabled) throw new Error(`config/voices.json: "${v.id}" has generate on but is not enabled.`);
    if (!TIERS.includes(v.tier)) throw new Error(`config/voices.json: "${v.id}" has tier "${v.tier}"; use free, cheap, low, mid or premium.`);
    if (!v.sample.startsWith("/")) throw new Error(`config/voices.json: sample for "${v.id}" must start with "/".`);
    if (ids.has(v.id)) throw new Error(`config/voices.json: id "${v.id}" appears twice.`);
    ids.add(v.id);
  }
  const def = all.find((v) => v.id === config.default);
  if (!def) throw new Error(`config/voices.json: default "${config.default}" is not in the list.`);
  if (!def.enabled) throw new Error(`config/voices.json: default "${config.default}" is not enabled.`);
  if (!def.generate) throw new Error(`config/voices.json: default "${config.default}" must have generate on.`);
  return { all, defaultId: def.id };
}

const { all, defaultId } = load();

export const DEFAULT_VOICE_ID = defaultId;

/** All voices, including disabled ones. Use for synthesis metadata lookups that must work for picker-hidden voices. */
export const ALL_VOICES: Voice[] = all;

/** The voices on offer, in the order of the config file. */
export const ENABLED_VOICES: Voice[] = all.filter((v) => v.enabled);

/**
 * The voice for a stored or requested id. An id that is unknown, removed,
 * disabled or sample-only gives the default, so a stale choice on a device can
 * never select a voice that may not be recorded. Server code must resolve ids
 * through this and never take a model or voice name from the browser.
 */
export function resolveVoice(id: string | null | undefined): Voice {
  return (
    ENABLED_VOICES.find((v) => v.id === id && v.generate) ?? ENABLED_VOICES.find((v) => v.id === defaultId)!
  );
}

/**
 * Metadata for the voice the server says it used, for saving and display. Unlike resolveVoice it
 * also knows picker-hidden voices (the dedicated adult voice is `enabled: false`), so a library
 * entry keeps the voice that actually spoke it. Never use it to choose a voice for synthesis:
 * that permission check stays with resolveVoice.
 */
export function describeVoice(id: string | null | undefined): Voice {
  return ALL_VOICES.find((v) => v.id === id) ?? resolveVoice(id);
}


export const TIER_LABEL: Record<Tier, string> = {
  free: "Free",
  cheap: "Lowest cost",
  low: "Low cost",
  mid: "Mid cost",
  premium: "Premium",
};

/** What a picker shows under a voice's name: its description, else its label. */
export function voiceBlurb(v: Voice): string {
  return v.desc ?? v.label;
}
