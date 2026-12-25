// Module-level store for the in-flight Deepen state.
// DeepenPanel starts the job and navigates away; deepen-generating.tsx reads this store.
//
// Leave contract (issue #672): leaving the wait screen never stops the request. The moment the
// paid result arrives it is kept on the device and saved to the library from there
// (saveRecovery.keepAndSave), whichever screen is showing. Nothing here cancels or refunds:
// once the server has started the paid step the spend is real.
import { useSyncExternalStore } from "react";
import { type Manifestation, type VariationDuration } from "@/lib/library/model";
import { describeVoice } from "@/lib/voices";
import { ApiError, type VariationRecording } from "@/lib/api/client";
import { type SpeedStep, type CadenceStep } from "@/lib/voice/options";
import { failureRef } from "@/lib/failureRef";
import { newAttemptId } from "@/lib/attemptId";
import { keepAndSave, retryPendingSave } from "./saveRecovery";
import { reportUnanswered } from "../reportFailure";
import { api } from "../api";

export type DeepenParams = {
  parentId: string;
  /** The original wish, retained on the saved variation. */
  want: string;
  originalWish?: Promise<string | undefined>;
  /** The parent recording's current script text, if present. */
  sourceScript?: string;
  /** The parent recording's title — shown on the wait screen. */
  sourceTitle?: string;
  focus: string;
  name: string;
  voiceId: string;
  durationMinutes: VariationDuration;
  tone?: string;
  speedStep?: SpeedStep;
  cadenceStep?: CadenceStep;
};

export type DeepenState = {
  making: boolean;
  /** Wish text passed to GeneratingScreen. */
  wish: string;
  failedNote: string | null;
  /** Short display code from the server (≤ 8 chars). */
  supportCode: string | null;
  /** Full attempt ID — copied to clipboard; separate from the short supportCode. */
  attemptId: string | null;
  /** Short build tag from the server, included in the clipboard reference line. */
  build: string | null;
  /** True only when the server confirmed the refund was written. */
  creditReturned: boolean;
  savedId: string | null;
  fallback: boolean;
  /** parentId of the recording whose Deepen this session belongs to.
   *  DeepenPanel uses this to avoid showing a stale error from a different recording. */
  parentId: string | null;
};

const IDLE: Omit<DeepenState, "wish"> = {
  making: false,
  failedNote: null,
  supportCode: null,
  attemptId: null,
  build: null,
  creditReturned: false,
  savedId: null,
  fallback: false,
  parentId: null,
};

let state: DeepenState = { ...IDLE, wish: "" };
let storedParams: DeepenParams | null = null;
let storedAttemptId: string | null = null;
/** The current attempt's paid result when it arrived but could not be saved. Retry saves it again; no new API call. */
let unsavedResultId: string | null = null;
let unsavedFallback = false;

const subs = new Set<() => void>();
const set = (p: Partial<DeepenState>): void => {
  state = { ...state, ...p };
  subs.forEach((f) => f());
};
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
const snapshot = () => state;
export const useDeepen = (): DeepenState => useSyncExternalStore(subscribe, snapshot, snapshot);

let run = 0;

async function run_deepen(params: DeepenParams, mine: number, attemptId: string): Promise<void> {
  let r: VariationRecording;
  let originalWish: string | undefined;
  try {
    originalWish = params.originalWish ? await params.originalWish : params.want;
    r = await api.deepen(
      {
        parentId: params.parentId,
        want: originalWish ?? (params.sourceScript ? params.focus : params.want),
        sourceScript: params.sourceScript,
        focus: params.focus,
        name: params.name,
        voiceId: params.voiceId,
        durationMinutes: params.durationMinutes,
        variant: 0,
        ...(params.tone ? { tone: params.tone } : {}),
        ...(params.speedStep !== undefined ? { speedStep: params.speedStep } : {}),
        ...(params.cadenceStep !== undefined ? { cadenceStep: params.cadenceStep } : {}),
      },
      { attemptId },
    );
  } catch (e) {
    reportUnanswered("deepen", attemptId, e);
    if (run !== mine) return;
    const reason = e instanceof Error ? e.message : "Could not create the variation.";
    const ref = failureRef(e, { attemptId });
    const creditReturned = e instanceof ApiError && (e.data?.creditReturned === true || e.code === "attempt_refunded");
    set({ making: false, failedNote: reason, supportCode: ref.supportCode ?? null, attemptId: ref.attemptId ?? null, build: ref.build ?? null, creditReturned });
    return;
  }

  // The voice that actually spoke, as the server names it. describeVoice also knows the
  // picker-hidden dedicated adult voice, which resolveVoice would swap for the default.
  const usedVoice = describeVoice(r.voiceId);
  const variation: Manifestation = {
    id: r.id ?? crypto.randomUUID(),
    title: r.title || params.focus,
    want: originalWish ?? params.want,
    firstName: params.name,
    lines: r.lines,
    voiceId: usedVoice.id,
    voiceName: usedVoice.name,
    hasAudio: true,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    recordedAt: Date.now(),
    parentId: params.parentId,
    focus: r.focus || params.focus,
    durationMinutes: r.durationMinutes ?? params.durationMinutes,
    ...(params.tone ? { tone: params.tone as import("@/lib/delivery").ToneId } : {}),
    ...(params.speedStep !== undefined ? { speedStep: params.speedStep } : {}),
    ...(params.cadenceStep !== undefined ? { cadenceStep: params.cadenceStep } : {}),
    ...(r.starts ? { lineStarts: r.starts } : {}),
    ...(r.lineEnds ? { lineEnds: r.lineEnds } : {}),
  };
  // Paid for and on the device now. keepAndSave writes it to the pending store before the first
  // save attempt, so leaving, starting another Deepen or a force-quit cannot lose it; a save that
  // keeps failing is offered again from the Library banner and replayed on the next launch.
  const saved = await keepAndSave({ variation, bytes: new Uint8Array(r.audio), mime: r.mime });
  if (!saved.ok) reportUnanswered("deepen", attemptId, saved.reason, true);
  if (run !== mine) return; // the user left or started another Deepen; the Library banner covers a failure
  if (saved.ok) {
    set({ making: false, savedId: variation.id, fallback: r.source === "template" });
    return;
  }
  unsavedResultId = variation.id;
  unsavedFallback = r.source === "template";
  set({ making: false, failedNote: saved.reason, supportCode: null, attemptId: null, creditReturned: false });
}

/** Start a Deepen API call. Call before navigating to the deepen-generating route. */
export function startDeepen(params: DeepenParams): void {
  storedParams = params;
  storedAttemptId = newAttemptId();
  unsavedResultId = null;
  unsavedFallback = false;
  const mine = ++run;
  set({ ...IDLE, making: true, wish: params.sourceTitle || params.want, parentId: params.parentId });
  void run_deepen(params, mine, storedAttemptId);
}

/** Retry the last Deepen.
 *  When the previous API call succeeded but the save failed, saves that result again — no new
 *  API call, no new charge. Otherwise reuses the stored attempt ID for uncertain failures
 *  (network, 5xx) so the server can replay or refuse the same attempt instead of charging
 *  twice, and mints a fresh ID only when the server confirmed the refund was written (it
 *  answers a refunded ID with 409). */
export function retryDeepen(): void {
  if (!storedParams || !storedAttemptId) return;
  if (state.making) return; // synchronous guard: second tap fires after state.making is true

  if (unsavedResultId) {
    const id = unsavedResultId;
    const mine = ++run;
    set({ ...IDLE, making: true, wish: storedParams.sourceTitle || storedParams.want, parentId: storedParams.parentId });
    void retryPendingSave(id).then((saved) => {
      if (run !== mine) return;
      if (saved.ok) {
        unsavedResultId = null;
        set({ making: false, savedId: id, fallback: unsavedFallback });
      } else {
        set({ making: false, failedNote: saved.reason });
      }
    });
    return;
  }

  if (state.creditReturned) {
    storedAttemptId = newAttemptId();
  }
  const mine = ++run;
  set({ ...IDLE, making: true, wish: storedParams.sourceTitle || storedParams.want, parentId: storedParams.parentId });
  void run_deepen(storedParams, mine, storedAttemptId);
}

/** Leave the wait screen's state behind: resets the UI and marks the run stale.
 *  The in-flight api.deepen request is NOT aborted — the server does not observe an abort and
 *  may already have charged. When it completes, run_deepen keeps and saves the result exactly
 *  as it would on screen; a result that could not be saved stays in the pending store and the
 *  Library banner offers the retry. */
export function cancelDeepen(): void {
  unsavedResultId = null;
  run++;
  set({ ...IDLE });
}

/** Exposed for tests. */
export const getDeepenState = () => state;
