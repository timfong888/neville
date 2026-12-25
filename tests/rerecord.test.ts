import { describe, expect, it } from "vitest";
import { findMinorAgeLine, parseRerecord } from "@/lib/rerecord";

describe("re-record request", () => {
  it("accepts a tidy script and keeps the voice id", () => {
    const r = parseRerecord({ lines: ["  You are calm.  ", "", "You are  here."], voiceId: "x" }, 700);
    expect(r).toEqual({ ok: true, value: { lines: ["You are calm.", "You are here."], originalLines: null, hadRecording: true, voiceId: "x", speedStep: null, cadenceStep: null, tone: null, listenerName: null } });
  });

  it("passes tone through to the parsed value", () => {
    const r = parseRerecord({ lines: ["You are calm."], tone: "energetic" }, 700);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.tone).toBe("energetic");
  });

  it("refuses empty, malformed and over-long scripts", () => {
    expect(parseRerecord(null, 700).ok).toBe(false);
    expect(parseRerecord({ lines: "You are calm." }, 700).ok).toBe(false);
    expect(parseRerecord({ lines: [1, 2] }, 700).ok).toBe(false);
    expect(parseRerecord({ lines: ["   "] }, 700).ok).toBe(false);
    const long = parseRerecord({ lines: ["a".repeat(701)] }, 700);
    expect(long.ok).toBe(false);
    if (!long.ok) expect(long.error).toContain("701 characters");
    expect(parseRerecord({ lines: Array(41).fill("ok") }, 700).ok).toBe(false);
  });

  it("blocks stated ages under 18 without blocking adult ages", () => {
    expect(findMinorAgeLine(["A 17-year-old is here."])).toBe(0);
    expect(findMinorAgeLine(["Sixteen year old."])).toBe(0);
    expect(findMinorAgeLine(["A 22-year-old is here."])).toBeNull();
    expect(findMinorAgeLine(["Twenty two year old people are here."])).toBeNull();
  });

  it("joined phrase takes precedence: split 'twenty' + 'two year old' reads as 22, not 2", () => {
    expect(findMinorAgeLine(["twenty", "two year old"])).toBeNull();
  });

  it("catches plural forms split across lines ('sixteen years' / 'old')", () => {
    expect(findMinorAgeLine(["I am sixteen years", "old and grateful"])).toBe(0);
    expect(findMinorAgeLine(["I am 16 years", "old."])).toBe(0);
  });
});
