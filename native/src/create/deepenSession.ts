// Module-level store for the in-flight Deepen state.
// DeepenPanel starts the job and navigates away; deepen-generating.tsx reads this store.
import { useSyncExternalStore } from "react";
import { type Manifestation, type VariationDuration } from "@/lib/library/model";
import { resolveVoice } from "@/lib/voices";
import { ApiError } from "@/lib/api/client";
import { newAttemptId } from "@/lib/attemptId";
import { library } from "../seams/library";

export type DeepenParams = {
  parentId: string;
  /** The parent recording's wish — shown in GeneratingScreen. */
  want: string;
  focus: string;
  name: string;
  voiceId: string;
  durationMinutes: VariationDuration;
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
  creditReturned: boolean;
  savedId: string | null;
  /** True when a background (stale) save failed all retries — user can call retryStaleSaves(). */
  staleSavePending: boolean;
};

let state: DeepenState = {
  making: false,
  wish: "",
  failedNote: null,
  supportCode: null,
  attemptId: null,
  creditReturned: false,
  savedId: null,
  staleSavePending: false,
};
let storedParams: DeepenParams | null = null;
let storedAttemptId: string | null = null;

/** Retained when api.deepen succeeds but library.save fails so retry can re-save without a new API call. */
let pendingResult: { variation: Manifestation; bytes: Uint8Array; mime: string } | null = null;

/** Paid results whose background save failed all retries — flushed by retryStaleSaves(). */
const staleSaveQueue: Array<{ variation: Manifestation; bytes: Uint8Array; mime: string }> = [];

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
  try {
    const { api } = await import("../api");
    const r = await api.deepen(
      {
        parentId: params.parentId,
        want: params.want,
        focus: params.focus,
        name: params.name,
        voiceId: params.voiceId,
        durationMinutes: params.durationMinutes,
        variant: 0,
      },
      { attemptId },
    );
    // Build the result now so a superseded run can still save it.
    const usedVoice = resolveVoice(r.voiceId);
    const variation: Manifestation = {
      id: r.id ?? crypto.randomUUID(),
      title: r.title || params.focus,
      want: params.want,
      firstName: params.name,
      lines: r.lines,
      voiceId: usedVoice.id,
      voiceName: usedVoice.name,
      hasAudio: true,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      parentId: params.parentId,
      focus: r.focus || params.focus,
      durationMinutes: r.durationMinutes ?? params.durationMinutes,
    };
    const bytes = new Uint8Array(r.audio);
    // A newer run superseded ours while we were in flight — retry the save (bounded) so
    // the paid result is not lost.  Errors are never swallowed: on final failure the item
    // is queued for the next user-triggered retry via retryStaleSaves().
    if (run !== mine) {
      void (async () => {
        for (let attempt = 0; attempt < 3; attempt++) {
          if (attempt > 0) await new Promise<void>(res => setTimeout(res, attempt * 1_000));
          try {
            await library.save(variation, { bytes, mime: r.mime });
            return;
          } catch {
            // last attempt — fall through to queue
          }
        }
        staleSaveQueue.push({ variation, bytes, mime: r.mime });
        set({ staleSavePending: true });
      })();
      return;
    }
    // Retain the result so a save failure can be retried without another API call.
    const activeSave = { variation, bytes, mime: r.mime };
    pendingResult = activeSave;
    try {
      await library.save(activeSave.variation, { bytes: activeSave.bytes, mime: activeSave.mime });
    } catch (saveErr) {
      if (run !== mine) {
        // Superseded during save — salvage to stale queue so the paid result isn't lost
        // even if pendingResult was already cleared by a concurrent startDeepen/cancelDeepen.
        staleSaveQueue.push(activeSave);
        pendingResult = null;
        set({ staleSavePending: true });
        return;
      }
      throw saveErr;
    }
    pendingResult = null;
    if (run !== mine) return;
    set({ making: false, savedId: variation.id });
  } catch (e) {
    if (run !== mine) return;
    const reason = e instanceof Error ? e.message : "Could not create the variation.";
    const sc = e instanceof ApiError ? e.data?.supportCode : undefined;
    const aid = e instanceof ApiError ? e.data?.attemptId : undefined;
    const creditReturned = e instanceof ApiError ? e.data?.creditReturned === true : false;
    set({ making: false, failedNote: reason, supportCode: sc ?? null, attemptId: aid ?? null, creditReturned });
  }
}

/** Retry all saves that failed their background retries.
 *  Call when the user taps "Retry" on the stale-save banner, or on the next startDeepen. */
export function retryStaleSaves(): void {
  const queue = staleSaveQueue.splice(0);
  if (queue.length === 0) return;
  void (async () => {
    const failed: typeof queue = [];
    for (const item of queue) {
      try {
        await library.save(item.variation, { bytes: item.bytes, mime: item.mime });
      } catch {
        failed.push(item);
      }
    }
    if (failed.length > 0) {
      staleSaveQueue.push(...failed);
      set({ staleSavePending: true });
    } else {
      set({ staleSavePending: false });
    }
  })();
}

/** Start a Deepen API call. Call before navigating to the deepen-generating route. */
export function startDeepen(params: DeepenParams): void {
  storedParams = params;
  storedAttemptId = newAttemptId();
  pendingResult = null;
  if (staleSaveQueue.length > 0) retryStaleSaves();
  const mine = ++run;
  set({ making: true, wish: params.want, failedNote: null, supportCode: null, attemptId: null, creditReturned: false, savedId: null });
  void run_deepen(params, mine, storedAttemptId);
}

/** Retry the last Deepen.
 *  When a previous API call succeeded but library.save failed, retries the save only —
 *  no new API call, no new charge.  Otherwise reuses the stored attempt ID for uncertain
 *  failures (network, 5xx) to prevent double-charging, and mints a fresh ID only when
 *  the previous failure was a confirmed credit refund (server rejects refunded IDs with 409). */
export function retryDeepen(): void {
  if (!storedParams || !storedAttemptId) return;

  // Retry the save only — API call already succeeded and was paid for.
  if (pendingResult) {
    const mine = ++run;
    const pending = pendingResult;
    set({ making: true, wish: storedParams.want, failedNote: null, supportCode: null, attemptId: null, creditReturned: false, savedId: null });
    void (async () => {
      try {
        await library.save(pending.variation, { bytes: pending.bytes, mime: pending.mime });
        if (run !== mine) return;
        pendingResult = null;
        set({ making: false, savedId: pending.variation.id });
      } catch (e) {
        if (run !== mine) return;
        const reason = e instanceof Error ? e.message : "Could not save the recording.";
        set({ making: false, failedNote: reason, supportCode: null, attemptId: null, creditReturned: false });
      }
    })();
    return;
  }

  if (state.creditReturned) {
    storedAttemptId = newAttemptId();
  }
  const mine = ++run;
  set({ making: true, wish: storedParams.want, failedNote: null, supportCode: null, attemptId: null, creditReturned: false, savedId: null });
  void run_deepen(storedParams, mine, storedAttemptId);
}

/** Cancel the current Deepen: resets UI immediately and marks the run stale.
 *  The in-flight api.deepen request is NOT aborted — the server does not observe the
 *  AbortSignal and may already have charged; aborting the fetch would lose that paid
 *  result.  When the stale request eventually completes, run_deepen saves it silently
 *  via the `run !== mine` path so no credit is wasted. */
export function cancelDeepen(): void {
  pendingResult = null;
  run++;
  // staleSavePending is intentionally preserved — the queued item still needs retrying.
  set({ making: false, failedNote: null, supportCode: null, attemptId: null, creditReturned: false, savedId: null });
}

/** Exposed for tests. */
export const getDeepenState = () => state;
export const getStaleSaveQueueLength = () => staleSaveQueue.length;
