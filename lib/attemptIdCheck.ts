// No imports: the server's telemetry uses this, and tests stub the modules lib/attemptId pulls in.
const ATTEMPT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Returns true when `id` is a canonical UUID v4 attempt ID. */
export const isValidAttemptId = (id: string): boolean => ATTEMPT_ID_RE.test(id);

/** The id as it may leave in telemetry and alerts: the header is request-controlled, so anything but a UUID is "unknown". */
export const safeAttemptId = (id: string): string => (isValidAttemptId(id) ? id : "unknown");
