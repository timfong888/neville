// App-level store for the library item re-record flow (#206). Lives outside any
// screen, so the HTTP request keeps running when the user navigates away.
// Pattern follows native/src/create/session.ts.
import { useSyncExternalStore } from "react";
import { type RerecordEvent, type RerecordState, INITIAL_STATE, savedNotRecorded, transition } from "@/lib/rerecordState";
import { ApiError } from "@/lib/api/client";
import { failureRef, keepsAttempt } from "@/lib/failureRef";
import { detectPaywallError } from "@/lib/paywall";
import { resolveVoice, describeVoice } from "@/lib/voices";
import { isFixedRecordingVoice } from "@/lib/adult/voiceContract";
import type { Manifestation } from "@/lib/library/model";
import { PAYWALL_ENABLED } from "./config";
import { api } from "./api";
import { library } from "./seams/library";
import { audio } from "./seams/audio";
import { nowPlaying } from "./player/nowPlayingStore";
import { MUSIC_ENABLED } from "./player/musicStore";
import { markCreditsSpent, refreshCredits } from "./creditsStore";
import { reportUnanswered } from "./reportFailure";
import { keepAndSave, onRerecordSaved, saveKept } from "./create/saveRecovery";
import { type RerecordRequest, beginAttempt, endAttempt, requestFor, restoreAttempt, sameRequest } from "./unfinishedRerecord";

type Session = { id: string; state: RerecordState };
let session: Session = { id: "", state: INITIAL_STATE };

/**
 * A request with no answer by now has failed (as in Create), so it cannot hold the session for good. The server's limit
 * is 60 s. The download of the answer, which may be paid for, then gets the same time again.
 */
const GIVE_UP_MS = 90_000;

const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());

/** A paid request is out, or its recording is being saved. Nothing else may take the session until it ends (NEV-102). */
const inFlight = () => session.state.status === "recording" || session.state.status === "charged";

/** What a recording shows when the session is not its own. */
const SAVED_NOT_RECORDED = savedNotRecorded();
const resting = (hasAudio: boolean, hasUnrecordedEdit?: boolean) => (hasAudio && !hasUnrecordedEdit ? INITIAL_STATE : SAVED_NOT_RECORDED);

function setState(id: string, state: RerecordState): void {
  session = { id, state };
  notify();
}

function dispatch(id: string, event: RerecordEvent): RerecordState {
  if (session.id !== id) return INITIAL_STATE;
  const next = transition(session.state, event);
  if (next !== session.state) setState(id, next);
  return next;
}

/**
 * Called when the library detail screen is shown. Keeps the session if it is this item's, or if any
 * recording is in flight. Otherwise resets for this id, restoring saved_not_recorded from the durable
 * library flag when present.
 */
export function initSession(id: string, hasAudio: boolean, hasUnrecordedEdit?: boolean): void {
  if (session.id === id || inFlight()) return;
  setState(id, resting(hasAudio, hasUnrecordedEdit));
}

/** Clears the "no recordings left" refusal after a purchase, or once the balance shows recordings again. */
export function purchaseSettled(id: string, hasAudio: boolean, hasUnrecordedEdit?: boolean): void {
  dispatch(id, { type: "purchase_settled", hasRecording: hasAudio && !hasUnrecordedEdit });
}

/** Fire after saving an edit. While another recording is in flight the library flag alone carries the edit. */
export function editSaved(id: string): void {
  if (session.id === id || !inFlight()) setState(id, SAVED_NOT_RECORDED);
}

// A kept copy can also be saved from Home. "Tap Re-Record" must not stay on the page then: that tap would pay again.
onRerecordSaved((m) => {
  if (session.id === m.id && !inFlight()) setState(m.id, resting(m.hasAudio, m.hasUnrecordedEdit));
});

const NOT_SAVED = "is paid for but could not be saved. Free some space on this phone, then tap Re-Record.";

function playSaved({ id, title }: Manifestation): void {
  void nowPlaying.play({
    id,
    title: title || "Neville",
    route: `/library/${id}`,
    empty: "",
    prepare: async () => {
      const src = await library.audioUri(id);
      if (!src) return null;
      return {
        clips: [src],
        loop: false,
        music: MUSIC_ENABLED,
        at: (_i: number) => ({ title: title || "Neville", position: 1, total: 1, itemId: id }),
      };
    },
  });
}

/** Start a re-recording for `m`. `chosenVoiceId` overrides the stored voice (defaults to stored). Sends nothing while any recording is in flight. */
export async function startRecording(m: Manifestation, chosenVoiceId?: string, originalVoiceId = m.voiceId): Promise<void> {
  const id = m.id;
  if (inFlight()) return;
  initSession(id, m.hasAudio, m.hasUnrecordedEdit); // another page may have taken the session since this one was shown
  const after = dispatch(id, { type: "record_tap" });
  if (after.status !== "recording") return; // wrong state

  const voiceId = chosenVoiceId ?? resolveVoice(m.voiceId).id;

  // A paid copy that was never saved comes first. Nothing is sent unless it is in the library.
  try {
    const choices = { speedStep: m.speedStep, cadenceStep: m.cadenceStep, tone: m.tone };
    const same = (kept?: RerecordRequest) => !!kept && sameRequest(kept, requestFor(m, voiceId, originalVoiceId));
    // The page reads its choices again once the copy is saved, so the new ones are put on the phone before that.
    const last = await saveKept(id, async (kept) => {
      if (!same(kept.rerecord)) await beginAttempt({ ...m, hasAudio: true, recordedAt: kept.recordedAt }, voiceId, kept.voiceId);
    });
    if (last && !last.saved.ok) {
      dispatch(id, { type: "server_failed", reason: `Your last recording ${NOT_SAVED} No recording was used.`, creditReturned: false });
      return;
    }
    if (last && same(last.kept.rerecord)) {
      dispatch(id, { type: "server_charged", balance: null });
      dispatch(id, { type: "server_done" });
      playSaved(m);
      return;
    }
    if (last) {
      const held = await library.get(id);
      if (!held) throw new Error("deleted");
      m = { ...held, ...choices };
      originalVoiceId = held.voiceId;
    }
  } catch {
    dispatch(id, { type: "server_failed", reason: "Your saved recordings could not be checked. Tap Re-Record to try again. No recording was used.", creditReturned: false });
    return;
  }

  const pendingEdit = m.hasAudio && m.hasUnrecordedEdit && !isFixedRecordingVoice(originalVoiceId);
  const options = {
    originalVoiceId,
    ...(pendingEdit ? { hasUnrecordedEdit: true as const } : { originalLines: m.hasAudio ? m.lines : undefined }),
    hadRecording: m.hasAudio,
    speedStep: m.speedStep, cadenceStep: m.cadenceStep, ...(m.tone ? { tone: m.tone } : {}),
    listenerName: m.firstName || undefined,
  };
  const { attempt, earlier } = await beginAttempt(m, voiceId, originalVoiceId);
  const { attemptId } = attempt;
  const controller = new AbortController();
  const startGiveUp = () => setTimeout(() => controller.abort(), GIVE_UP_MS);
  let giveUp = startGiveUp();
  const onAnswer = () => { clearTimeout(giveUp); giveUp = startGiveUp(); };
  let received = false;
  try {
    const r = await api.rerecord(m.lines, voiceId, { ...options, attemptId, signal: controller.signal, onAnswer }).finally(() => clearTimeout(giveUp));
    if (r.voiceId && r.voiceId !== voiceId) {
      console.warn("[voice_mismatch]", { requested: voiceId, used: r.voiceId, id });
    }

    const balance = r.creditsBalance !== undefined ? r.creditsBalance : null;
    dispatch(id, { type: "server_charged", balance });

    // If no balance header, refresh the credits badge in the background.
    if (balance === null && PAYWALL_ENABLED) {
      void refreshCredits().catch(() => undefined);
    }

    // describeVoice (not resolveVoice) so a picker-hidden dedicated voice keeps its own id/name.
    const usedVoice = describeVoice(r.voiceId);
    const now = Date.now();
    const startsOk = r.starts != null && r.starts.length === r.lines.length;
    const endsOk = r.lineEnds != null && r.lineEnds.length === r.lines.length;
    const updated: Manifestation = {
      ...m,
      voiceId: usedVoice.id,
      voiceName: usedVoice.name,
      hasAudio: true,
      updatedAt: now,
      recordedAt: now,
      hasUnrecordedEdit: false,
      ...(m.speedStep !== undefined ? { speedStep: m.speedStep } : {}),
      ...(m.cadenceStep !== undefined ? { cadenceStep: m.cadenceStep } : {}),
      ...(m.tone !== undefined ? { tone: m.tone } : {}),
      ...(startsOk ? { lineStarts: r.starts } : { lineStarts: undefined }), // server field 'starts' maps to manifest field 'lineStarts'
      ...(endsOk ? { lineEnds: r.lineEnds } : { lineEnds: undefined }),
    };
    received = true;
    const saved = await keepAndSave({ variation: { ...updated, rerecord: attempt.request }, bytes: new Uint8Array(r.audio), mime: r.mime });
    if (!saved.ok) throw new Error(saved.reason);

    dispatch(id, { type: "server_done" });

    // Autoplay through the app-level controller.
    playSaved(m);
  } catch (e) {
    reportUnanswered("rerecord", attemptId, e, received);
    const startedEarlier = e instanceof ApiError && e.code === "attempt_already_used" ? earlier : undefined;
    if (!received && !keepsAttempt(e, (startedEarlier ?? attempt).sentAt)) await endAttempt(id, attempt);
    else if (startedEarlier) await restoreAttempt(id, attempt, startedEarlier);

    const pe = detectPaywallError(e, PAYWALL_ENABLED);
    if (pe?.type === "no_credits") {
      markCreditsSpent();
      dispatch(id, { type: "server_402" });
      return;
    }

    const reason =
      received ? `Your recording ${NOT_SAVED}`
      : e instanceof ApiError && e.message
        ? e.message
        : "The recording could not be made just now.";
    const creditReturned = e instanceof ApiError && e.data?.creditReturned === true;
    const code = e instanceof ApiError ? e.code : undefined;
    const hint = e instanceof ApiError ? e.data?.hint : undefined;
    // attemptId, supportCode and build together: the Library failure row copies all three.
    dispatch(id, { type: "server_failed", reason, creditReturned, code, hint, ...failureRef(e, { attemptId }) });
  }
}

const subscribe = (fn: () => void) => {
  subs.add(fn);
  return () => void subs.delete(fn);
};

/** The state of this recording: the session's when it is this recording's, otherwise read from the saved recording `m`. */
export function useRerecordState(id: string, m?: Manifestation | null): RerecordState {
  const state = () => (session.id === id ? session.state : m ? resting(m.hasAudio, m.hasUnrecordedEdit) : INITIAL_STATE);
  return useSyncExternalStore(subscribe, state, state);
}

/** True while another recording is in flight: Re-Record here would send nothing. */
export function useAnotherInFlight(id: string): boolean {
  const another = () => session.id !== id && inFlight();
  return useSyncExternalStore(subscribe, another, another);
}

/** Returns the current state snapshot without React hooks. For use in tests only. */
export function getRerecordState(id: string): RerecordState {
  return session.id === id ? session.state : INITIAL_STATE;
}
