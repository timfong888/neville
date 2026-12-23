// UUID v4 for one user action (create, re-record, new variation).
// Framework-free: used by web, native and server code.
import { newId } from "@/lib/library/model";

/** Returns a new UUID v4 attempt ID. */
export const newAttemptId = newId;

const ATTEMPT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Returns true when `id` is a canonical UUID v4 attempt ID. */
export const isValidAttemptId = (id: string): boolean => ATTEMPT_ID_RE.test(id);

/** The id as it may leave in telemetry and alerts: the header is request-controlled, so anything but a UUID is "unknown". */
export const safeAttemptId = (id: string): string => (isValidAttemptId(id) ? id : "unknown");

/** "Reference 7F3A-91C2": first 8 hex chars of a UUID, uppercase, grouped. */
export function shortRef(id: string): string {
  const h = id.replace(/-/g, "").slice(0, 8).toUpperCase();
  return `${h.slice(0, 4)}-${h.slice(4, 8)}`;
}

/** "b56f1666": first 8 hex chars of a UUID, lowercase, as the support code shown to users. */
export function codeRef(id: string): string {
  return id.replace(/-/g, "").slice(0, 8).toLowerCase();
}

/** Clipboard text for the Copy button: "Neville ref <uuid> <ISO time UTC> [build]". */
export function copyLine(id: string, build = ""): string {
  const t = new Date().toISOString();
  return build ? `Neville ref ${id} ${t} ${build}` : `Neville ref ${id} ${t}`;
}

/**
 * Clipboard text using the best available ID: attemptId takes precedence over supportCode.
 * `build` has no default: every caller must say which build it is naming, so none can drop it.
 * The native screens reach this only through `referenceText` (native/src/reference.ts).
 */
export function clipboardText(
  attemptId: string | null | undefined,
  supportCode: string | null | undefined,
  build: string,
): string {
  return copyLine(attemptId ?? supportCode ?? "", build);
}
