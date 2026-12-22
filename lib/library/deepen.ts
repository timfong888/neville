import { MAX_LINE, MAX_LINES, type Manifestation } from "./model";

/** The longest text /api/deepen accepts: a full library script joined with spaces. */
export const MAX_DEEPEN_SOURCE_CHARS = MAX_LINES * (MAX_LINE + 1);

/** What Deepen expands: the recording's current script, or its original wish when it has no lines. */
export function deepenSourceText(m: Pick<Manifestation, "lines" | "want">): string {
  return m.lines.map((l) => l.trim()).filter(Boolean).join(" ") || m.want;
}
