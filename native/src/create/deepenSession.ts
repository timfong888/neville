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
  supportCode: string | null;
  creditReturned: boolean;
  savedId: string | null;
};

let state: DeepenState = {
  making: false,
  wish: "",
  failedNote: null,
  supportCode: null,
  creditReturned: false,
  savedId: null,
};
let storedParams: DeepenParams | null = null;
let storedAttemptId: string | null = null;

const subs = new Set<() => void>();
const set = (p: Partial<DeepenState>): void => {
  state = { ...state, ...p };
  subs.forEach((f) => f());
};
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
const snapshot = () => state;
export const useDeepen = (): DeepenState => useSyncExternalStore(subscribe, snapshot, snapshot);

let run = 0;
let controller: AbortController | null = null;

async function run_deepen(params: DeepenParams, mine: number, attemptId: string): Promise<void> {
  controller = new AbortController();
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
      { attemptId, signal: controller.signal },
    );
    if (run !== mine) return;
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
    await library.save(variation, { bytes: new Uint8Array(r.audio), mime: r.mime });
    if (run !== mine) return;
    set({ making: false, savedId: variation.id });
  } catch (e) {
    if (run !== mine) return;
    const reason = e instanceof Error ? e.message : "Could not create the variation.";
    const sc = e instanceof ApiError ? (e.data?.supportCode ?? e.data?.attemptId) : undefined;
    const creditReturned = e instanceof ApiError ? !!(e.data?.creditReturned) : false;
    set({ making: false, failedNote: reason, supportCode: sc ?? null, creditReturned });
  }
}

/** Start a Deepen API call. Call before navigating to the deepen-generating route. */
export function startDeepen(params: DeepenParams): void {
  storedParams = params;
  storedAttemptId = newAttemptId();
  const mine = ++run;
  set({ making: true, wish: params.want, failedNote: null, supportCode: null, creditReturned: false, savedId: null });
  void run_deepen(params, mine, storedAttemptId);
}

/** Retry the last Deepen.
 *  Reuses the stored attempt ID for uncertain failures (network, local-save) so a
 *  duplicate cannot charge twice.  Mints a fresh ID when the previous failure was a
 *  confirmed credit refund — the server rejects refunded attempt IDs with 409. */
export function retryDeepen(): void {
  if (!storedParams || !storedAttemptId) return;
  if (state.creditReturned) {
    storedAttemptId = newAttemptId();
  }
  const mine = ++run;
  set({ making: true, wish: storedParams.want, failedNote: null, supportCode: null, creditReturned: false, savedId: null });
  void run_deepen(storedParams, mine, storedAttemptId);
}

/** Cancel any in-flight call, abort the fetch, and reset state. */
export function cancelDeepen(): void {
  controller?.abort();
  run++;
  set({ making: false, failedNote: null, supportCode: null, creditReturned: false, savedId: null });
}

/** Exposed for tests. */
export const getDeepenState = () => state;
