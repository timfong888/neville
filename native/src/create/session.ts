// The Create flow's state, shared by its three screens: the wish being typed, the
// free-creation count, and the script and recording once made. Rules are in lib/create.ts.
import { useSyncExternalStore } from "react";
import { FALLBACK_TITLE, FREE_STORAGE_KEY, type Made, type ScriptMode, SCRIPT_MODE_KEY, isPlatformRefusal, makeManifestation, nextVariant, noteForReason, parseCount, pickOnCreate, seeSettingsVoice, toManifestation, wishRequest } from "@/lib/create";
import { newAttemptId, codeRef } from "@/lib/attemptId";
import { DEFAULT_CADENCE_STEP, DEFAULT_SPEED_STEP, resolveCadence, resolveSpeed, type CadenceStep, type SpeedStep } from "@/lib/voice/options";
import { DEFAULT_TONE_ID, resolveTone, type ToneId } from "@/lib/delivery";
import { DRAFT_STORAGE_KEY, parseDraft } from "@/lib/draftStore";
import { createAccess, isSignedIn } from "@/lib/createGate";
import { getFirstName } from "../profileNameStore";
import { newId } from "@/lib/library/model";
import { lineStarts } from "@/lib/audio";
import { detectPaywallError, type PaywallError } from "@/lib/paywall";
import { ApiError, type Recording } from "@/lib/api/client";
import { failureRef } from "@/lib/failureRef";
import { describeVoice, resolveVoice } from "@/lib/voices";
import { FALLBACK_VOICE_ID } from "../seams/voiceConstants";
import { currentView } from "../accountStore";
import { api } from "../api";
import { PAYWALL_ENABLED } from "../config";
import { kv } from "../seams/kv";
import { library } from "../seams/library";
import { settings } from "../seams/settings";
import { keepAndSave } from "./saveRecovery";

export type CreateState = {
  want: string;
  /** Free creations used on this device. */
  used: number;
  variant: number;
  /** The free creations are used up and one more was asked for. */
  gate: boolean;
  making: boolean;
  /** A voice picked on the Create page; null means the Settings choice. Cleared when the Settings voice changes. */
  picked: string | null;
  /** The voice the next recording uses: the pick, else the Settings choice. */
  voiceId: string;
  voiceName: string;
  speedStep: SpeedStep;
  cadenceStep: CadenceStep;
  /** The tone for the next recording; loaded from Settings and persisted there. */
  tone: ToneId;
  made: Made | null;
  /** The Library id of `made` once saved; empty until then. */
  savedId: string;
  /** Set when a paywall signal is received (402, 401, or 504 with paywall on). */
  paywallError: PaywallError | null;
  /** Whether to use the person's exact words or enhance with AI. */
  scriptMode: ScriptMode;
};

let state: CreateState = { want: "", used: 0, variant: 0, gate: false, making: false, picked: null, voiceId: FALLBACK_VOICE_ID, voiceName: resolveVoice(FALLBACK_VOICE_ID).name, speedStep: DEFAULT_SPEED_STEP, cadenceStep: DEFAULT_CADENCE_STEP, tone: DEFAULT_TONE_ID, made: null, savedId: "", paywallError: null, scriptMode: "enhance" };
const subs = new Set<() => void>();
const set = <P extends Partial<CreateState>>(p: P): P => {
  state = { ...state, ...p };
  subs.forEach((f) => f());
  return p;
};
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
const snapshot = () => state;
export const useCreate = (): CreateState => useSyncExternalStore(subscribe, snapshot, snapshot);

// Storage can refuse (private mode, full disk). The form still works; it just is not kept.
const read = (key: string) => kv.get(key).catch(() => null);
const write = (key: string, value: string | null) => void (value === null ? kv.remove(key) : kv.set(key, value)).catch(() => undefined);

/** Whether this device can read a script aloud itself. Browsers can; the phone build cannot yet. */
export const canSpeak = (): boolean => typeof (globalThis as { speechSynthesis?: unknown }).speechSynthesis !== "undefined";

/** The state for a voice id: its id and the name to show. */
const voice = (id: string) => ({ voiceId: id, voiceName: resolveVoice(id).name });

// The Settings voice last seen; the rules are in lib/create.ts.
let settingsVoice: string | null = null;
function voiceNow(settingsVoiceId: string) {
  const next = seeSettingsVoice({ picked: state.picked, settingsVoice }, settingsVoiceId);
  settingsVoice = next.settingsVoice;
  return { picked: next.picked, ...voice(next.voiceId) };
}

let typed = false;
/** Reads what the device keeps: the draft, the count, the chosen voice/speed/cadence, and the script mode. Run when the wish step shows. */
export async function load(): Promise<void> {
  const [draft, used, chosen, modeRaw] = await Promise.all([read(DRAFT_STORAGE_KEY), read(FREE_STORAGE_KEY), settings.read(), read(SCRIPT_MODE_KEY)]);
  const scriptMode: ScriptMode = modeRaw === "exact" ? "exact" : "enhance";
  // Typing that began before storage answered wins over the stored draft.
  const { want } = parseDraft(draft);
  set({
    ...(typed ? {} : { want }),
    used: parseCount(used),
    ...voiceNow(chosen.voiceId),
    speedStep: resolveSpeed(chosen.speedStep).id,
    cadenceStep: resolveCadence(chosen.cadenceStep).id,
    tone: resolveTone(chosen.tone).id,
    scriptMode,
  });
}

/** Picks the speed step for the next recording. `asDefault` also makes it the Settings choice. */
export async function pickSpeed(id: SpeedStep, asDefault = true): Promise<boolean> {
  set({ speedStep: resolveSpeed(id).id });
  return asDefault ? settings.write({ speedStep: id }) : true;
}

/** Picks the cadence step for the next recording. `asDefault` also makes it the Settings choice. */
export async function pickCadence(id: CadenceStep, asDefault = true): Promise<boolean> {
  set({ cadenceStep: resolveCadence(id).id });
  return asDefault ? settings.write({ cadenceStep: id }) : true;
}

/** Picks the tone for this creation only — does not change the Settings default. */
export function pickTone(id: ToneId): void {
  set({ tone: resolveTone(id).id });
}

/** Typing saves the draft, so a trip to Settings or a restart keeps it (#100). */
export function edit(p: { want?: string }): void {
  typed = true;
  set(p);
  write(DRAFT_STORAGE_KEY, state.want ? JSON.stringify({ want: state.want }) : null);
}

/** Picks the voice for the next recording here on Create. `asDefault` also makes it the Settings choice. */
export async function pickVoice(id: string, asDefault = false): Promise<boolean> {
  const next = pickOnCreate({ picked: state.picked, settingsVoice }, id, state.voiceId, asDefault);
  settingsVoice = next.settingsVoice;
  set({ picked: next.picked, ...voice(next.voiceId) });
  return asDefault ? settings.write({ voiceId: next.voiceId }) : true;
}

/** Clears the paywall error state (e.g. when the user dismisses the sheet). */
export function clearPaywallError(): void {
  set({ paywallError: null });
}

/** Switches between exact and enhance writing modes and persists the choice. */
export function setScriptMode(mode: ScriptMode): void {
  set({ scriptMode: mode });
  write(SCRIPT_MODE_KEY, mode);
}

/** Exposes the current state snapshot for tests; not for use in component code. */
export const getCreateState = () => state;

let run = 0;
let countGeneration = 0;
let currentAttemptId = "";
let lastDisclosedVoice = "standard";
function rememberVoiceDisclosure(error: unknown) {
  if (error instanceof ApiError && error.code === "voice_route_changed") {
    lastDisclosedVoice = error.data?.fixedVoice?.id ?? "standard";
  }
}
/** The wish the current `made` was asked for. The form can change afterwards. */
let asked: { want: string; name: string; speedStep?: string; cadenceStep?: string; tone?: string } = { want: "", name: "" };
async function generate(variant: number, restore: () => void, disclosedVoiceId: string): Promise<void> {
  lastDisclosedVoice = disclosedVoiceId;
  const mine = ++run;
  const attemptId = newAttemptId();
  currentAttemptId = attemptId;
  // Capture speed/cadence/tone from state before the async settings.read(): pickSpeed/pickCadence
  // update state synchronously but write to storage async, so storage may be stale.
  // tone is captured here because pickTone is a per-creation override that never writes to settings.
  const { speedStep, cadenceStep, tone } = state;
  // Capture the user's on-screen pick before the async settings.read(), because
  // voiceNow() may clear state.picked if it detects the settings voice changed.
  const capturedPicked = state.picked;
  set({ making: true, made: null, savedId: "", variant, paywallError: null });
  const wish = { want: state.want, name: getFirstName() };
  let failureReported = false;
  const reportFailure = (stage: "network" | "settings", reason_code: "timeout" | "server_error" | "network_error" | "settings_error", id = attemptId) => {
    if (failureReported) return;
    failureReported = true;
    void api.clientEvent("attempt_failed", { attempt_id: id, route: "manifest", stage, reason_code }).catch(() => {});
  };

  try {
  if (PAYWALL_ENABLED) {
    // Paywall path: call api.manifest directly so we can intercept 401/402/504.
    // The watchdog timer covers only the network call, not settings.read(), so
    // the abort window aligns with the billable work.
    let controller: AbortController | undefined;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    try {
      const chosen = await settings.read();
      const { voiceId: resolvedVoiceId } = set(voiceNow(chosen.voiceId));
      const voiceId = capturedPicked ?? resolvedVoiceId;
      const scriptMode = state.scriptMode;

      // Retry once on a pure network error (non-ApiError, non-Abort) with the same
      // attempt ID, keeping the server's idempotency guard from charging twice.
      for (let attempt = 0; attempt < 2; attempt++) {
        // 90 s covers: server budget ~52 s (maxDuration 60 s) + ~38 s for request
        // upload and audio-body download. The signal governs the full api.manifest
        // call including response body, so on a very slow link the timer can still
        // fire after the server has charged but before the body arrives.
        controller = new AbortController();
        timeoutId = setTimeout(() => controller!.abort(), 90_000);
        let r: Recording | undefined;
        let caughtErr: unknown;
        try {
          r = await api.manifest(wishRequest({ ...wish, variant, ...chosen, voiceId, scriptMode, speedStep, cadenceStep, tone }), { attemptId, signal: controller.signal, disclosedVoiceId });
        } catch (e) {
          caughtErr = e;
          rememberVoiceDisclosure(e);
        }
        clearTimeout(timeoutId);
        timeoutId = undefined;
        if (caughtErr instanceof ApiError && caughtErr.status >= 500) {
          reportFailure("network", caughtErr.status === 504 ? "timeout" : "server_error");
        } else if (caughtErr instanceof Error && caughtErr.name === "AbortError") {
          reportFailure("network", "timeout");
        } else if (r === undefined && !(caughtErr instanceof ApiError) && (attempt === 1 || run !== mine)) {
          reportFailure("network", "network_error");
        }
        const apiError = caughtErr instanceof ApiError ? caughtErr : undefined;
        const gateBlock = apiError?.code === "content_policy" || apiError?.code === "not_recordable";
        const platformRefusal = isPlatformRefusal(apiError?.code, apiError?.data?.reason);
        const restoreAttempt = !gateBlock || platformRefusal;
        if (run !== mine) {
          if (r === undefined && restoreAttempt) restore();
          return;
        }

        if (r !== undefined) {
          asked = { ...wish, speedStep, cadenceStep, tone };
          const voice = describeVoice(r.voiceId);
          const made: Made = {
            title: r.source === "template" ? FALLBACK_TITLE : (r.title ?? FALLBACK_TITLE),
            lines: r.lines,
            note: r.source === "template" ? noteForReason(r.reason, r.term) : r.scriptMode === "exact" ? "Your words, spoken to you." : "",
            recording: { audio: r.audio, mime: r.mime, voiceId: voice.id, voiceName: voice.name, requestedVoiceId: r.requestedVoiceId ?? voiceId, ...(r.voiceRoute ? { voiceRoute: r.voiceRoute } : {}), starts: r.starts ?? lineStarts(r.lines), ...(r.starts ? { audioStarts: r.starts } : {}), ...(r.lineEnds ? { audioEnds: r.lineEnds } : {}) },
            ...(r.scriptMode === "exact" ? { scriptMode: "exact" as const } : {}),
            attemptId: r.attemptId ?? attemptId,
            ...(r.build ? { build: r.build } : {}),
            tone,
            speedStep,
            cadenceStep,
          };
          set({ making: false, made });
          return;
        }

        const pe = detectPaywallError(caughtErr, true);
        if (pe) {
          restore();
          set({ making: false, paywallError: pe });
          return;
        }

        const isAbort = caughtErr instanceof Error && caughtErr.name === "AbortError";
        if (apiError || isAbort) {
          // Server responded (ApiError) or watchdog fired (AbortError) — no retry.
          const why = apiError
            ? apiError.message
            : "This is taking too long. A recording may already have been used. Check your balance, then try again.";
          const ref = apiError ? failureRef(apiError) : undefined;
          const support = ref?.supportCode ?? ref?.attemptId;
          if (restoreAttempt) restore();
          const creditReturned = apiError?.data?.creditReturned === true;
          const made: Made = {
            title: FALLBACK_TITLE,
            lines: [],
            note: why,
            recording: null,
            attemptId,
            ...(isAbort ? { supportCode: codeRef(attemptId) } : support ? { supportCode: support } : {}),
            ...(ref?.build ? { build: ref.build } : {}),
            ...(gateBlock ? { gateBlock: true as const } : {}),
            ...(platformRefusal ? { platformRefusal: true as const } : {}),
            ...(creditReturned ? { creditReturned: true as const } : {}),
          };
          asked = { ...wish, speedStep, cadenceStep, tone };
          set({ making: false, made });
          return;
        }
        // Pure network error — retry once with the same attempt ID.
      }

      // Both network attempts failed: show a reference code and fire a client event.
      restore();
      const made: Made = {
        title: FALLBACK_TITLE,
        lines: [],
        note: "No connection to Neville. Check your signal, then try again.",
        recording: null,
        attemptId,
        supportCode: codeRef(attemptId),
        creditReturned: true as const,
        networkError: true as const,
      };
      asked = { ...wish, speedStep, cadenceStep };
      set({ making: false, made });
    } catch (e) {
      clearTimeout(timeoutId);
      reportFailure("settings", "settings_error");
      restore();
      if (run !== mine) return;
      // Unexpected failure (e.g. settings.read() error).
      const made: Made = {
        title: FALLBACK_TITLE,
        lines: [],
        note: "Your app settings could not be read. Try restarting Neville.",
        recording: null,
        attemptId,
        supportCode: codeRef(attemptId),
        creditReturned: true as const,
        tone, speedStep, cadenceStep,
      };
      asked = { ...wish, speedStep, cadenceStep, tone };
      set({ making: false, made });
    }
    return;
  }

  // Original non-paywall path: read settings here (the PAYWALL path reads its own copy above).
  const chosen = await settings.read();
  const { voiceId: resolvedVoiceId } = set(voiceNow(chosen.voiceId));
  const voiceId = capturedPicked ?? resolvedVoiceId;
  const scriptMode = state.scriptMode;
  const made = await makeManifestation({
    manifest: async (...args) => {
      try {
        return await api.manifest(args[0], { ...args[1], disclosedVoiceId });
      } catch (e) {
        rememberVoiceDisclosure(e);
        if (e instanceof ApiError && e.status >= 500) {
          reportFailure("network", e.status === 504 ? "timeout" : "server_error");
        }
        throw e;
      }
    },
  }, { ...wish, variant, ...chosen, voiceId, scriptMode, speedStep, cadenceStep, tone }, canSpeak(), attemptId);
  if (made.networkError) {
    reportFailure("network", "network_error", made.attemptId ?? attemptId);
  }
  if (!made.recording && (!made.gateBlock || made.platformRefusal)) restore();
  // A newer request, or leaving the flow, replaces this one.
  if (run !== mine) return;
  asked = { ...wish, speedStep, cadenceStep, tone };
  if (made.recording) made.recording.requestedVoiceId ??= voiceId;
  set({ making: false, made: { ...made, tone, speedStep, cadenceStep } });
  } catch (e) {
    // Outer catch: covers any rejection that escapes both paywall branches.
    // The PAYWALL inner catch handles its own path and always returns before reaching here.
    reportFailure("settings", "settings_error");
    restore();
    if (run !== mine) return;
    const errMade: Made = {
      title: FALLBACK_TITLE,
      lines: [],
      note: "Your app settings could not be read. Try restarting Neville.",
      recording: null,
      attemptId,
      supportCode: codeRef(attemptId),
    };
    asked = { ...wish, speedStep, cadenceStep };
    set({ making: false, made: errMade });
  }
}

/** The attempt ID for the most recent generation, for the reference display. */
export function getAttemptId(): string { return currentAttemptId; }

/** Counts one free creation. False, with the gate shown, when a signed-out user has none left. A signed-in user is not held to the count (#164). */
function spend(): (() => void) | null {
  const { account, checked } = currentView();
  const access = createAccess(account, checked, state.used);
  // Still asking who is signed in: the button is disabled meanwhile, so this is only a guard.
  if (access === "checking") return null;
  if (access === "blocked") {
    set({ gate: true });
    return null;
  }
  const signedIn = isSignedIn(account);
  set({ gate: false });
  if (!signedIn) {
    set({ used: state.used + 1 });
    write(FREE_STORAGE_KEY, String(state.used));
  }
  const generation = countGeneration;
  let reserved = !signedIn;
  return () => {
    if (!reserved || generation !== countGeneration) return;
    reserved = false;
    set({ used: state.used - 1, gate: false });
    write(FREE_STORAGE_KEY, String(state.used));
  };
}

/** Starts a recording for the typed wish. False when there is no wish, no free creation left, or a request is already in flight. */
export function create(disclosedVoiceId = "standard"): boolean {
  if (state.making || !state.want.trim()) return false;
  const restore = spend();
  if (!restore) return false;
  void generate(0, restore, disclosedVoiceId);
  return true;
}
export function newVariation(): boolean {
  if (state.making) return false;
  const restore = spend();
  if (!restore) return false;
  void generate(nextVariant(state.variant), restore, lastDisclosedVoice);
  return true;
}
/** Back to the wish step. A request still running is dropped. */
export function leave(): void {
  run++;
  set({ making: false, made: null, savedId: "" });
}
/** "Reset demo": the free creations start again. */
export function reset(): void {
  leave();
  countGeneration++;
  set({ used: 0, gate: false });
  write(FREE_STORAGE_KEY, "0");
}

/**
 * Replaces the recording in `made` after a re-record on the recording screen.
 * Also updates the saved library item when `savedId` is set. Timing belongs to the
 * audio, so it is replaced with the new one's, or cleared when there is none.
 */
export async function updateMade(audio: ArrayBuffer, mime: string, voiceId: string, lines: string[], starts?: number[], lineEnds?: number[], requestedVoiceId?: string, voiceRoute?: "adult"): Promise<void> {
  const made = state.made;
  if (!made) return;
  const used = describeVoice(voiceId);
  const updated: Made = {
    ...made,
    lines,
    recording: {
      audio,
      mime,
      voiceId: used.id,
      voiceName: used.name,
      ...(requestedVoiceId ? { requestedVoiceId } : {}),
      ...(voiceRoute ? { voiceRoute } : {}),
      starts: starts ?? lineStarts(lines),
      ...(starts ? { audioStarts: starts } : {}),
      ...(lineEnds ? { audioEnds: lineEnds } : {}),
    },
    tone: state.tone,
    speedStep: state.speedStep,
    cadenceStep: state.cadenceStep,
  };
  set({ made: updated });
  if (state.savedId) {
    const existing = await library.get(state.savedId);
    if (existing) {
      await library.save(
        { ...existing, lines, voiceId: used.id, voiceName: used.name, hasAudio: true, updatedAt: Date.now(), recordedAt: Date.now(), hasUnrecordedEdit: false, lineStarts: starts, lineEnds },
        { bytes: new Uint8Array(audio), mime },
      );
    }
  }
}

// Serialize title writes so a slower earlier rename cannot overwrite a later one.
let titleWrites: Promise<void> = Promise.resolve();
function persistTitle(id: string, title: string): Promise<void> {
  const write = titleWrites.then(() => library.rename(id, title));
  titleWrites = write.catch(() => undefined);
  return write;
}

/** Updates the title of the in-memory recording and the saved library item when savedId is set. */
export async function renameRecording(title: string): Promise<void> {
  const made = state.made;
  if (!made) return;
  const id = state.savedId;
  if (id) await persistTitle(id, title);
  if (state.made && state.made.attemptId === made.attemptId) set({ made: { ...state.made, title } });
}

/**
 * The Library id of each piece of audio, and its title when first saved. saveRecovery never writes
 * over an id the Library already holds, so a second recording under the first one's id would be lost.
 * Keyed by the audio itself: a rename or an undone re-record keeps the id, new audio gets its own.
 */
const takes = new WeakMap<ArrayBuffer, { id: string; title: string }>();

/**
 * Keeps the result in the Library on this device and gives its id. Rejects with a message to show;
 * the recording then stays on the device, and calling this again retries under the same id.
 */
export async function save(): Promise<string> {
  const made = state.made;
  if (!made) throw new Error("Nothing to save.");
  if (state.savedId) return state.savedId;
  const audio = made.recording?.audio;
  const take = (audio && takes.get(audio)) ?? { id: newId(), title: made.title };
  const { id } = take;
  const variation = toManifestation(made, asked, id);
  if (made.recording && audio) {
    takes.set(audio, take);
    const saved = await keepAndSave({ variation, bytes: new Uint8Array(audio), mime: made.recording.mime });
    if (!saved.ok) throw new Error(saved.reason);
  } else {
    await library.save(variation, null);
  }
  // A new variation has a different attemptId — don't claim savedId for a recording the user moved on from.
  // A rename preserves attemptId, so the check survives a title change.
  const currentMade = state.made;
  if (currentMade != null && currentMade.attemptId === made.attemptId) {
    // Audio re-recorded while the save ran is not in the Library yet, so it must not read as saved.
    if (currentMade.recording?.audio === audio) set({ savedId: id });
    // Renamed during the save, or after a failed one that was retried elsewhere: the saved title is stale.
    if (currentMade.title !== take.title) {
      await persistTitle(id, currentMade.title);
    }
  }
  return id;
}
