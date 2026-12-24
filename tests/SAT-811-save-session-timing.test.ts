// SAT-811: saving a programming-mode session keeps timing for the saved audio, not the loop.
import { describe, expect, it } from "vitest";
import { composeSession, savedRecording, scriptTiming } from "@/lib/repetitionClient";
import { parseWav, toWav } from "@/lib/repetition";

const rate = 8000;

describe("SAT-811: saving a programming-mode session", () => {
  it("stores one start per saved line, as rising shares of the saved audio", async () => {
    // Three script lines (2 s, 2 s, 1 s) and the refrain (1.5 s).
    const seconds = [2, 2, 1, 1.5];
    const total = seconds.reduce((a, b) => a + b);
    const allStarts = seconds.map((_, i) => seconds.slice(0, i).reduce((a, b) => a + b, 0) / total);
    const allEnds = seconds.map((s, i) => allStarts[i] + s / total);
    const lines = ["Line one.", "Line two.", "It is done."];
    const session = (await composeSession({
      audio: new Blob([toWav(new Int16Array(total * rate).fill(100), rate)]),
      scriptLines: lines,
      starts: allStarts,
      refrain: "Thank you.",
      minutes: 1,
      bellOn: false,
    }))!;

    const saved = savedRecording({ ...session, ...scriptTiming(allStarts, allEnds, lines.length) });

    // The saved audio is the script alone, 5 s long.
    const wav = parseWav(await (await fetch(saved.url)).arrayBuffer())!;
    expect(wav.pcm.length).toBe(5 * rate);
    for (const [values, expected] of [
      [saved.starts!, [0, 0.4, 0.8]],
      [saved.ends!, [0.4, 0.8, 1]],
    ]) {
      expect(values).toHaveLength(lines.length);
      expect(values.every((v) => v >= 0 && v <= 1)).toBe(true);
      expect(values).toEqual([...values].sort((a, b) => a - b));
      expected.forEach((e, i) => expect(values[i]).toBeCloseTo(e, 6));
    }
  });

  it("never pairs the script audio with the looped session's timing", () => {
    const saved = savedRecording({ url: "session", saveUrl: "script", starts: [0, 0.1, 0.2, 0.9] });
    expect(saved).toEqual({ url: "script", starts: undefined, ends: undefined });
  });
});
