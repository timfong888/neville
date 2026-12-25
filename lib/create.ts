// The Create flow's rules: a wish in, a script and its recording out. Framework-free,
// so the native app, the web build and tests share them. Wording matches app/page.tsx.
import { ApiError, type Api, type WishRequest } from "@/lib/api/client";
import { failureRef } from "@/lib/failureRef";
import { FREE_ANON_GENERATIONS } from "@/lib/architecture";
import { lineStarts } from "@/lib/audio";
import { codeRef } from "@/lib/attemptId";
import { MAX_NAME, MAX_WANT, type Draft } from "@/lib/draftStore";
import type { Manifestation } from "@/lib/library/model";
import { VARIANT_COUNT, displayTitle, toYouStatement } from "@/lib/script";
import { describeVoice, resolveVoice } from "@/lib/voices";
import type { ToneId } from "@/lib/delivery";
import type { SpeedStep, CadenceStep } from "@/lib/voice/options";

export { MAX_NAME, MAX_WANT };

export const EXAMPLES = [
  "I am calm and confident when I speak",
  "I am healthy and strong",
  "I run my own business doing work I love",
  "I have a loving, easy relationship with my family",
];

/** Where the free-creation count is kept on the device. */
export const FREE_STORAGE_KEY = "nv_free";
/** Where the script mode choice is kept on the device. */
export const SCRIPT_MODE_KEY = "nv_script_mode";
export type ScriptMode = "exact" | "enhance";

/** The count as stored; anything unreadable is zero. */
export const parseCount = (raw: string | null): number => {
  const n = Number(raw ?? "0");
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
};
/** Free creations left on this device without an account. */
export const freeLeft = (used: number): number => Math.max(0, FREE_ANON_GENERATIONS - used);
export const freeBanner = (used: number): string => {
  const left = freeLeft(used);
  return left > 0 ? `${left} free ${left === 1 ? "creation" : "creations"} left without an account.` : "You have used your free creations.";
};
export const nextVariant = (v: number): number => (v + 1) % VARIANT_COUNT;

/**
 * Whether this selector button should appear as the active/highlighted choice.
 * True when the button's mode matches the current scriptMode.
 * Used by the Create screen's "Enhance with AI" / "My own words" selector.
 */
export function selectorButtonActive(scriptMode: ScriptMode, buttonMode: ScriptMode): boolean {
  return scriptMode === buttonMode;
}

/** The title when there is no recording. It is not about the wish, as on the website's Save. */
export const FALLBACK_TITLE = "A moment of calm";

/**
 * The voice for the next recording: the one picked on the Create page when it may be
 * recorded, else the Settings choice. Picking on Create does not change Settings (#150).
 */
export function voiceFor(picked: string | null | undefined, settingsVoiceId: string | null | undefined): string {
  return picked && resolveVoice(picked).id === picked ? picked : resolveVoice(settingsVoiceId).id;
}

/** What Create remembers about the voice: its own pick, and the Settings voice it last saw. */
export type VoicePick = { picked: string | null; settingsVoice: string | null };
export const NO_PICK: VoicePick = { picked: null, settingsVoice: null };

/**
 * Called with the Settings voice each time it is read. A pick on Create lasts until the
 * Settings voice changes: a newer choice there wins. The first reading clears nothing.
 */
export function seeSettingsVoice(p: VoicePick, settingsVoiceId: string): VoicePick & { voiceId: string } {
  const changed = p.settingsVoice !== null && p.settingsVoice !== settingsVoiceId;
  const picked = changed ? null : p.picked;
  return { picked, settingsVoice: settingsVoiceId, voiceId: voiceFor(picked, settingsVoiceId) };
}

/**
 * A voice picked on Create. `asDefault` means the caller also saves it to Settings, so it is
 * recorded as the Settings voice here and that write does not clear the pick.
 */
export function pickOnCreate(p: VoicePick, id: string, current: string, asDefault = false): VoicePick & { voiceId: string } {
  const voiceId = voiceFor(id, current);
  return { picked: voiceId, settingsVoice: asDefault ? voiceId : p.settingsVoice, voiceId };
}

/** The wish as typed, and the choices from Settings. */
export type Wish = Draft & { voiceId?: string | null; variant?: number; pace?: unknown; tone?: unknown; speedStep?: unknown; cadenceStep?: unknown; scriptMode?: ScriptMode };

/** The body of `POST /api/manifest`. The server checks every field again. */
export function wishRequest(w: Wish): WishRequest {
  return {
    want: w.want.trim().slice(0, MAX_WANT),
    name: w.name.trim().slice(0, MAX_NAME),
    voiceId: resolveVoice(w.voiceId).id,
    variant: w.variant ?? 0,
    pace: w.pace,
    tone: w.tone,
    speedStep: w.speedStep,
    cadenceStep: w.cadenceStep,
    ...(w.scriptMode === "exact" ? { scriptMode: "exact" as const } : {}),
  };
}

/** What the script and recording steps show. `recording` is null when only a script could be given. */
export type Made = {
  lines: string[];
  /** About the wish only when the server vetted it and recorded it. */
  title: string;
  /** Why this is not the recording that was asked for, or which mode was used. */
  note: string;
  recording: {
    audio: ArrayBuffer; mime: string; voiceId: string; voiceName: string;
    /** Voice selection this take was requested with, distinct from the actual voice. */
    requestedVoiceId?: string;
    voiceRoute?: "adult";
    /** Start shares (0–1) for playback timing. May be audio-based or character-count estimated. */
    starts: number[];
    /** Only set when starts came from actual audio timing (X-Line-Starts header). */
    audioStarts?: number[];
    /** Only set when line ends came from actual audio timing (X-Line-Ends header). */
    audioEnds?: number[];
  } | null;
  /** "exact" when the script uses the person's own sentences unchanged. */
  scriptMode?: "exact";
  /** The attempt ID for this generation, used to show a reference on failure. */
  attemptId?: string;
  /** First 8 hex chars of the attempt_id from the server error; shown as the support reference. */
  supportCode?: string;
  /** Short build tag from the server, included in the Copy reference line. */
  build?: string;
  /** A content refusal; the user must not be offered a script to play. */
  gateBlock?: boolean;
  /** A provider refusal, not a local policy block; restore the free attempt. */
  platformRefusal?: true;
  /** True when all adult writer models failed and the route returned adult_writer_unavailable. */
  adultWriterFailed?: true;
  /** True when the failure path confirmed the credit was not consumed (e.g. network error, quota block). */
  creditReturned?: true;
  /** Delivery settings used to produce this recording; absent for pre-707 recordings. */
  tone?: ToneId;
  speedStep?: SpeedStep;
  cadenceStep?: CadenceStep;
  /** True when the failure was a network error that never reached the server (request did not start). */
  networkError?: true;
};

/** Untagged not_recordable responses may be local blocks, not provider refusals. */
export function isPlatformRefusal(code: string | undefined, reason: string | undefined): boolean {
  return code === "not_recordable" && (reason === "writer_refused" || reason === "voice_refused");
}

/** The server's words, plus when a daily limit lifts: its day is the UTC date (lib/limits.ts). */
const withReset = (e: ApiError): string => (e.code === "visitor_full" || e.code === "day_full" ? `${e.message} It resets at midnight UTC.` : e.message);

/** The user-facing note when the server returned a template script instead of a personal one. */
export function noteForReason(reason: string | undefined, term?: string): string {
  if (reason === "withheld") {
    return term
      ? `The word "${term}" held this wish back. Try describing adults only. This is a general script.`
      : "That wish was held back. Try describing adults only. This is a general script.";
  }
  return "A personal script could not be written just now, so this is a general one.";
}

/**
 * One request writes the script and records it. Any failure returns only its
 * message, never script lines that could be played in the device's voice.
 */
export async function makeManifestation(api: Pick<Api, "manifest">, w: Wish, _deviceVoice: boolean, attemptId?: string): Promise<Made> {
  // Try the request; on a network error (non-ApiError) retry once with the same attempt ID
  // so the server's idempotency guard prevents a double charge.
  let lastNetworkError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await api.manifest(wishRequest(w), { attemptId });
      const voice = describeVoice(r.voiceId);
      return {
        title: r.source === "template" ? FALLBACK_TITLE : (r.title ?? FALLBACK_TITLE),
        lines: r.lines,
        note: r.source === "template" ? noteForReason(r.reason, r.term) : r.scriptMode === "exact" ? "Your words, spoken to you." : "",
        recording: { audio: r.audio, mime: r.mime, voiceId: voice.id, voiceName: voice.name, ...(r.requestedVoiceId ? { requestedVoiceId: r.requestedVoiceId } : {}), ...(r.voiceRoute ? { voiceRoute: r.voiceRoute } : {}), starts: r.starts ?? lineStarts(r.lines), ...(r.starts ? { audioStarts: r.starts } : {}), ...(r.lineEnds ? { audioEnds: r.lineEnds } : {}) },
        ...(r.scriptMode === "exact" ? { scriptMode: "exact" as const } : {}),
        ...(r.attemptId ? { attemptId: r.attemptId } : { attemptId }),
        ...(r.build ? { build: r.build } : {}),
      };
    } catch (e) {
      // ApiError means the server responded — don't retry; show the server's message.
      if (e instanceof ApiError) {
        const why = withReset(e);
        const ref = failureRef(e);
        const support = ref.supportCode ?? ref.attemptId;
        const gateBlock = e.code === "content_policy";
        const adultWriterFailed = e.code === "adult_writer_unavailable";
        const refused = e.code === "not_recordable";
        const platformRefusal = isPlatformRefusal(e.code, e.data?.reason);
        const creditReturned = refused ? e.data?.creditReturned === true : !gateBlock && !adultWriterFailed && e.data?.creditReturned !== false;
        return {
          title: FALLBACK_TITLE,
          lines: [],
          note: why,
          recording: null,
          attemptId,
          ...(support ? { supportCode: support } : {}),
          ...(ref.build ? { build: ref.build } : {}),
          ...(gateBlock || refused ? { gateBlock: true as const } : {}),
          ...(platformRefusal ? { platformRefusal: true as const } : {}),
          ...(adultWriterFailed ? { adultWriterFailed: true as const } : {}),
          ...(creditReturned ? { creditReturned: true as const } : {}),
        };
      }
      // Network / timeout error on first attempt — retry once with the same attempt ID.
      lastNetworkError = e;
    }
  }
  // Both attempts failed with a network error.
  // Use the client-side attempt ID as the support code so the failure screen shows a reference.
  const support = attemptId ? codeRef(attemptId) : undefined;
  return {
    title: FALLBACK_TITLE,
    lines: [],
    note: "No connection to Neville. Check your signal, then try again.",
    recording: null,
    attemptId,
    ...(support ? { supportCode: support } : {}),
    creditReturned: true as const,
    networkError: true as const,
  };
}

/** The line being spoken at `at`, a share of the clip from 0 to 1. */
export function lineAt(starts: number[], at: number): number {
  let i = 0;
  while (i + 1 < starts.length && starts[i + 1] <= at) i++;
  return i;
}

/**
 * Which script line is spoken at progress `at` (0–1) in a Player queue clip at `index`.
 * The queue alternates recording clips (even indices) and gap clips (odd indices).
 * Returns null for a gap clip — the line display should hold its last value instead.
 */
export function lineForProgress(index: number, at: number, starts: number[]): number | null {
  if (index % 2 === 1) return null; // gap clip between recordings
  return lineAt(starts, at);
}

/**
 * True when `arr` is safe to pass to `lineAt` / `lineForProgress`:
 * - correct length for the script
 * - every value is finite
 * - every value is in [0, 1]
 * - values are non-decreasing (monotonic order)
 */
function lineStartsValid(arr: number[], lineCount: number): boolean {
  return (
    arr.length === lineCount &&
    arr.every((v) => Number.isFinite(v) && v >= 0 && v <= 1) &&
    arr.every((v, i) => i === 0 || v >= arr[i - 1])
  );
}

/**
 * The line-start offsets the player should use. Prefers stored real offsets from
 * Manifestation.lineStarts when they are structurally valid (correct length,
 * finite, in [0, 1], monotonically non-decreasing); falls back to the
 * character-proportion estimate otherwise.
 */
export function resolveLineStarts(stored: number[] | undefined, lines: string[]): number[] {
  if (stored !== undefined && lineStartsValid(stored, lines.length)) return stored;
  return lineStarts(lines);
}

/** Label for the "go to playlist" button on the recording screen. */
export const playlistLabel = (savedId: string): string =>
  savedId ? "My playlist" : "Save and open playlist";

/** The Library tab route in the native app. */
export const LIBRARY_TAB_ROUTE = "/(tabs)/library" as const;

/** The Library route on the web. */
export const LIBRARY_WEB_ROUTE = "/library" as const;

/** The Library item for a result, as the website's Save builds it. */
export function toManifestation(made: Made, w: Wish, id: string, now = Date.now()): Manifestation {
  const audioStarts = made.recording?.audioStarts;
  const audioEnds = made.recording?.audioEnds;
  return {
    id,
    title: made.title,
    want: w.want.trim(),
    firstName: w.name.trim(),
    lines: made.lines,
    voiceId: made.recording?.voiceId ?? "",
    voiceName: made.recording?.voiceName ?? "Device voice",
    hasAudio: !!made.recording,
    createdAt: now,
    updatedAt: now,
    ...(made.recording ? { recordedAt: now } : {}),
    ...(typeof made.speedStep === "string" ? { speedStep: made.speedStep } : typeof w.speedStep === "string" ? { speedStep: w.speedStep } : {}),
    ...(typeof made.cadenceStep === "string" ? { cadenceStep: made.cadenceStep } : typeof w.cadenceStep === "string" ? { cadenceStep: w.cadenceStep } : {}),
    ...(typeof made.tone === "string" ? { tone: made.tone as import("./delivery").ToneId } : typeof w.tone === "string" ? { tone: w.tone as import("./delivery").ToneId } : {}),
    ...(audioStarts && audioStarts.length === made.lines.length ? { lineStarts: audioStarts } : {}),
    ...(audioEnds && audioEnds.length === made.lines.length ? { lineEnds: audioEnds } : {}),
  };
}
