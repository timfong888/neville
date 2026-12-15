// Pure step logic for the Generating and Generating Failed screens.
// No React Native imports — safe to test with the root vitest run.

export type StepName = 'Understanding' | 'Writing' | 'Recording' | 'Saving';
export type StepStatus = 'done' | 'active' | 'pending';
export type GeneratingStep = { name: StepName; status: StepStatus };

export const STEP_NAMES: StepName[] = ['Understanding', 'Writing', 'Recording', 'Saving'];

// ms elapsed when each step becomes active
export const STEP_START_MS: readonly number[] = [0, 8_000, 22_000, 48_000];

/** Returns done/active/pending for each step based on elapsed generation time. */
export function stepStates(elapsedMs: number): GeneratingStep[] {
  return STEP_NAMES.map((name, i) => {
    const start = STEP_START_MS[i] ?? 0;
    const nextStart = STEP_START_MS[i + 1];
    if (nextStart !== undefined && elapsedMs >= nextStart) return { name, status: 'done' };
    if (elapsedMs >= start) return { name, status: 'active' };
    return { name, status: 'pending' };
  });
}

/** Index of the step that was active when the failure occurred. */
export function failedStepIndex(elapsedMs: number): number {
  for (let i = STEP_NAMES.length - 1; i >= 0; i--) {
    if (elapsedMs >= (STEP_START_MS[i] ?? 0)) return i;
  }
  return 0;
}

/**
 * Steps for the failed screen: steps before the failed one are done,
 * the failed step is 'active' (shown in red), the rest are pending.
 */
export function stepStatesOnFail(elapsedMs: number): GeneratingStep[] {
  const idx = failedStepIndex(elapsedMs);
  return STEP_NAMES.map((name, i) => {
    if (i < idx) return { name, status: 'done' };
    if (i === idx) return { name, status: 'active' };
    return { name, status: 'pending' };
  });
}

/** Extract the primary error sentence from a note (before any "Here is …" script offer). */
export function primaryError(note: string): string {
  const idx = note.indexOf('Here is');
  return idx > 0 ? note.slice(0, idx).trim() : note.trim();
}
