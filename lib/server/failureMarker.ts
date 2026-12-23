// Attempts with a failure event from this instance, so the reply can tell the app not to report it
// again (#587). Its own module, so tests that stub telemetry keep the reply headers working.
const MAX = 10_000;
const failed = new Set<string>();
export const markFailureRecorded = (attemptId: string): void => {
  if (failed.size >= MAX) failed.delete(failed.values().next().value!);
  failed.add(attemptId);
};
export const failureRecorded = (attemptId: string): boolean => failed.has(attemptId);
export const resetFailureMarks = (): void => failed.clear();
