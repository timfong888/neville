// Variation request builder for the guided-visualization feature (issue #326).
// Phase 2 (issue #300) will pass a VariationRequest to createRecording(input, deps).
// Phase 1 uses a temporary route (app/api/deepen/route.ts) that calls this function
// and then calls writeVisualizationScript + synthesize directly.
import "server-only";
import { DURATION_WORD_BUDGET, type VariationDuration, normaliseFocus } from "@/lib/library/model";

export type VariationRequestOpts = {
  /** Id of the source recording. */
  parentId: string;
  /** "I am …" focus text (already user-supplied; normalised here). */
  focus: string;
  durationMinutes: VariationDuration;
  voiceId: string;
  /** The source text sent to the AI writer — joined script lines for a Deepen, or the original wish for Create. */
  want: string;
  /** The listener's first name. */
  name: string;
  attemptId: string;
  variant: number;
};

export type VariationRequest = VariationRequestOpts & {
  /** Computed word budget for the chosen duration. */
  wordBudget: number;
  /** Focus normalised to start with "I am". */
  focus: string;
};

/** Build a fully-resolved variation request ready for the create pipeline. */
export function createVariationRequest(opts: VariationRequestOpts): VariationRequest {
  return {
    ...opts,
    focus: normaliseFocus(opts.focus),
    wordBudget: DURATION_WORD_BUDGET[opts.durationMinutes],
  };
}
