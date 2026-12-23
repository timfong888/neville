// Attempts with a failure event from this instance, so the reply can tell the app not to report it
// again (#587). Its own module, so tests that stub telemetry keep the reply headers working.
const failed = new Set<string>();
export const markFailureRecorded = (attemptId: string): void => void failed.add(attemptId);
export const failureRecorded = (attemptId: string): boolean => failed.has(attemptId);
export const resetFailureMarks = (): void => failed.clear();
