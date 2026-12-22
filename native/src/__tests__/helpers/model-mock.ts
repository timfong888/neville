// These constants are intentionally hardcoded rather than imported from "@/lib/library/model".
// Tests that use makeLibraryModelMock call jest.mock("@/lib/library/model", () => require(...)),
// which means the module factory executes before the real module is initialized; importing from
// the mocked module here would cause a circular initialization and undefined constant reads.
const MAX_LINE = 400;
const MAX_LINES = 40;

export function makeLibraryModelMock(overrides: { defaultFocus?: (title: string) => string } = {}) {
  const MAX_DEEPEN_SOURCE_CHARS = MAX_LINES * (MAX_LINE + 1);
  return {
    VARIATION_DURATIONS: [3, 5, 10],
    MAX_FOCUS: 120,
    MAX_DEEPEN_SOURCE_CHARS,
    defaultFocus: overrides.defaultFocus ?? (() => "I am at peace"),
    normaliseFocus: (s: string) => s,
    deepenHasScript: (m: { lines?: string[] }) => m.lines?.some((l: string) => l.trim().length > 0) ?? false,
    deepenSourceText: (m: { lines?: string[]; want?: string }) => {
      const source = m.lines?.some((l: string) => l.trim().length > 0)
        ? m.lines.map((l: string) => l.trim()).filter((l: string) => l.length > 0).join(" ")
        : (m.want ?? "").trim();
      let result = source.slice(0, MAX_DEEPEN_SOURCE_CHARS);
      // Back up one code unit when the slice boundary falls inside a surrogate pair.
      const last = result.charCodeAt(result.length - 1);
      if (last >= 0xD800 && last <= 0xDBFF) result = result.slice(0, -1);
      return result;
    },
  };
}
