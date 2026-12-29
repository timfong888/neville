// App-level store for the library item re-record flow (#206). Lives outside any
// screen, so the HTTP request keeps running when the user navigates away.
// Pattern follows native/src/create/session.ts.
import { useSyncExternalStore } from "react";
import { type RerecordEvent, type RerecordState, INITIAL_STATE, savedNotRecorded, transition } from "@/lib/rerecordState";
import { ApiError } from "@/lib/api/client";
import { failureRef } from "@/lib/failureRef";
import { detectPaywallError } from "@/lib/paywall";
import { newAttemptId } from "@/lib/attemptId";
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

type Session = { id: string; state: RerecordState };
let session: Session = { id: "", state: INITIAL_STATE };

const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());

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

const restingState = (hasAudio: boolean, hasUnrecordedEdit?: boolean): RerecordState =>
  hasAudio && !hasUnrecordedEdit ? INITIAL_STATE : savedNotRecorded();

/**
 * Called when the library detail screen mounts. If the item is the active
 * session, its in-flight state is kept. Otherwise resets for this id,
 * restoring saved_not_recorded from the durable library flag when present.
 */
export function initSession(id: string, hasAudio: boolean, hasUnrecordedEdit?: boolean): void {
  if (session.id === id) return; // already tracking: keep state across nav
  setState(id, restingState(hasAudio, hasUnrecordedEdit));
}

/** The account can record again, so the "no recordings left" refusal no longer applies. */
export function creditsAvailable(id: string, hasAudio: boolean, hasUnrecordedEdit?: boolean): void {
  if (session.id === id && session.state.status === "no_credits") setState(id, restingState(hasAudio, hasUnrecordedEdit));
}

/** Fire after saving an edit that removes the audio. */
export function editSaved(id: string): void {
  if (session.id !== id) {
    setState(id, savedNotRecorded());
  } else {
    dispatch(id, { type: "edit_saved" });
  }
}

/** Start a re-recording for `m`. `chosenVoiceId` overrides the stored voice (defaults to stored). Idempotent if already recording (double-tap guard). */
export async function startRecording(m: Manifestation, chosenVoiceId?: string, originalVoiceId = m.voiceId): Promise<void> {
  const id = m.id;
  const after = dispatch(id, { type: "record_tap" });
  if (after.status !== "recording") return; // guard rejected (double-tap or wrong state)

  const voiceId = chosenVoiceId ?? resolveVoice(m.voiceId).id;

  const attemptId = newAttemptId();
  let received = false;
  try {
    const pendingEdit = m.hasAudio && m.hasUnrecordedEdit && !isFixedRecordingVoice(originalVoiceId);
    const r = await api.rerecord(m.lines, voiceId, {
      originalVoiceId,
      ...(pendingEdit ? { hasUnrecordedEdit: true } : { originalLines: m.hasAudio ? m.lines : undefined }),
      hadRecording: m.hasAudio,
      speedStep: m.speedStep, cadenceStep: m.cadenceStep, ...(m.tone ? { tone: m.tone } : {}),
      listenerName: m.firstName || undefined, attemptId,
    });
    if (r.voiceId && r.voiceId !== voiceId) {
      console.warn("[voice_mismatch]", { requested: voiceId, used: r.voiceId, id });
    }

    // Another item took over the session while in flight: this paid recording is dropped, so report it.
    if (session.id !== id) {
      reportUnanswered("rerecord", attemptId, undefined, true);
      return;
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
    await library.save(updated, { bytes: new Uint8Array(r.audio), mime: r.mime });

    if (session.id !== id) return;
    dispatch(id, { type: "server_done" });

    // Autoplay through the app-level controller.
    void nowPlaying.play({
      id,
      title: m.title || "Neville",
      route: `/library/${id}`,
      empty: "",
      prepare: async () => {
        const src = await library.audioUri(id);
        if (!src) return null;
        return {
          clips: [src],
          loop: false,
          music: MUSIC_ENABLED,
          at: (_i: number) => ({ title: m.title || "Neville", position: 1, total: 1, itemId: id }),
        };
      },
    });
  } catch (e) {
    // Before the navigation guard: a failure counts even when the screen has moved on (#587).
    reportUnanswered("rerecord", attemptId, e, received);
    if (session.id !== id) return;

    const pe = detectPaywallError(e, PAYWALL_ENABLED);
    if (pe?.type === "no_credits") {
      markCreditsSpent();
      dispatch(id, { type: "server_402" });
      return;
    }

    const reason =
      e instanceof ApiError && e.message
        ? e.message
        : "The recording could not be made just now.";
    const creditReturned = e instanceof ApiError && e.data?.creditReturned === true;
    const code = e instanceof ApiError ? e.code : undefined;
    const hint = e instanceof ApiError ? e.data?.hint : undefined;
    // attemptId, supportCode and build together: the Library failure row copies all three.
    dispatch(id, { type: "server_failed", reason, creditReturned, code, hint, ...failureRef(e, { attemptId }) });
  }
}

export function useRerecordState(id: string): RerecordState {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
    () => (session.id === id ? session.state : INITIAL_STATE),
    () => (session.id === id ? session.state : INITIAL_STATE),
  );
}

/** Returns the current state snapshot without React hooks. For use in tests only. */
export function getRerecordState(id: string): RerecordState {
  return session.id === id ? session.state : INITIAL_STATE;
}
