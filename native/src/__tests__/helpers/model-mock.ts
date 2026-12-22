import { MAX_LINE, MAX_LINES } from "@/lib/library/model";

export function makeLibraryModelMock(overrides: { defaultFocus?: (title: string) => string } = {}) {
  const MAX_DEEPEN_SOURCE_CHARS = MAX_LINES * (MAX_LINE + 1);
  return {
    VARIATION_DURATIONS: [3, 5, 10],
    MAX_FOCUS: 120,
    MAX_DEEPEN_SOURCE_CHARS,
    defaultFocus: overrides.defaultFocus ?? (() => "I am at peace"),
    normaliseFocus: (s: string) => s,
    deepenHasScript: (m: { lines?: string[] }) => m.lines?.some((l: string) => l.trim().length > 0) ?? false,
    deepenTooLongNote: (source: string) => source.length > MAX_DEEPEN_SOURCE_CHARS ? "This script is too long to Deepen." : null,
    deepenSourceText: (m: { lines?: string[]; want?: string }) => {
      const source = m.lines?.some((l: string) => l.trim().length > 0)
        ? m.lines.map((l: string) => l.trim()).filter((l: string) => l.length > 0).join(" ")
        : (m.want ?? "").trim();
      return source;
    },
  };
}
