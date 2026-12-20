/**
 * Acceptance tests for the User Story:
 * "I can set pace, tone and natural pauses, so the voice sounds calm and never rushes."
 *
 * Covers tickets #10 (pace/tone controls), #226 (natural pauses / phrase splitting),
 * #77 (programming mode / repetition with pauses).
 *
 * Each test maps to one binary acceptance criterion (see the PR description).
 */
import { describe, expect, it } from "vitest";

// --- Delivery presets (ticket #10) ---
import {
  DEFAULT_PACE_ID,
  DEFAULT_TONE_ID,
  MAX_AUDIO_BYTES,
  PACES,
  TONES,
  fitPause,
  pauseFor,
  resolvePace,
  resolveTone,
  silenceBytes,
  speedFor,
  styleInstruction,
  stitchPcm,
} from "@/lib/delivery";

// --- Phrase splitting and pauses (ticket #226) ---
import {
  PAUSE_DEFAULTS,
  segmentLines,
  segmentsToPausedLines,
  splitPhrase,
} from "@/lib/speech/pauses";
import pauseConfig from "@/config/pauses.json";

// --- Speed/cadence user choices (#606 / voice options) ---
import {
  CADENCE_OPTIONS,
  DEFAULT_CADENCE_STEP,
  DEFAULT_SPEED_STEP,
  SPEED_OPTIONS,
  resolveCadence,
  resolveSpeed,
  speedStepToPaceId,
} from "@/lib/voice/options";

// --- Repetition / programming mode (ticket #77) ---
import {
  GAP_MS,
  MAX_REPEAT_MINUTES,
  REPEAT_MINUTES,
  buildSession,
  clampMinutes,
  gapAt,
} from "@/lib/repetition";

// --- Script writer prompt ---
import { SYSTEM as WRITER_SYSTEM } from "@/lib/prompt";

// =========================================================================
// AC-1  Pace and tone presets exist with Slow/Calm as defaults
// =========================================================================
describe("AC-1: Pace and tone presets exist with Slow/Calm defaults", () => {
  it("default pace is 'slow'", () => {
    expect(DEFAULT_PACE_ID).toBe("slow");
  });

  it("default tone is 'calm'", () => {
    expect(DEFAULT_TONE_ID).toBe("calm");
  });

  it("at least three pace options exist (Brisk, Slow, Very slow)", () => {
    const ids = PACES.map((p) => p.id);
    expect(ids).toContain("brisk");
    expect(ids).toContain("slow");
    expect(ids).toContain("very-slow");
    expect(PACES.length).toBeGreaterThanOrEqual(3);
  });

  it("at least four tone options exist (Energetic, Calm, Soft, Sleep)", () => {
    const ids = TONES.map((t) => t.id);
    expect(ids).toContain("energetic");
    expect(ids).toContain("calm");
    expect(ids).toContain("soft");
    expect(ids).toContain("sleep");
    expect(TONES.length).toBeGreaterThanOrEqual(4);
  });
});

// =========================================================================
// AC-2  Pace resolves from fixed presets; unknown ids fall back to default
// =========================================================================
describe("AC-2: Server resolves pace/tone from fixed presets; unknown ids fall back", () => {
  it("known pace id resolves to the correct preset", () => {
    expect(resolvePace("very-slow").id).toBe("very-slow");
    expect(resolvePace("brisk").speed).toBe(1.05);
  });

  it("unknown or missing pace id falls back to default (slow)", () => {
    expect(resolvePace("turbo").id).toBe("slow");
    expect(resolvePace(undefined).id).toBe("slow");
    expect(resolvePace(null).id).toBe("slow");
  });

  it("known tone id resolves to the correct preset", () => {
    expect(resolveTone("sleep").id).toBe("sleep");
    expect(resolveTone("soft").style).toMatch(/whisper/);
  });

  it("unknown or missing tone id falls back to default (calm)", () => {
    expect(resolveTone("angry").id).toBe("calm");
    expect(resolveTone(undefined).id).toBe("calm");
    expect(resolveTone(null).id).toBe("calm");
  });
});

// =========================================================================
// AC-3  Speed never causes rushing: clamped between 0.6 and 1.1
// =========================================================================
describe("AC-3: Speed is clamped so the voice never rushes", () => {
  it("every pace × tone combination produces speed in [0.6, 1.1]", () => {
    for (const p of PACES) {
      for (const t of TONES) {
        const s = speedFor(p, t);
        expect(s).toBeGreaterThanOrEqual(0.6);
        expect(s).toBeLessThanOrEqual(1.1);
      }
    }
  });

  it("only Brisk pace can exceed speed 1.0", () => {
    for (const p of PACES) {
      for (const t of TONES) {
        const s = speedFor(p, t);
        if (p.id !== "brisk") {
          expect(s).toBeLessThanOrEqual(1.0);
        }
      }
    }
    // Positive check: brisk actually delivers a speed > 1.0 for at least one tone.
    expect(speedFor(resolvePace("brisk"), resolveTone("energetic"))).toBeGreaterThan(1.0);
  });
});

// =========================================================================
// AC-4  Style instruction tells the model to be calm and never salesy
// =========================================================================
describe("AC-4: Style instruction tells the model to be calm, never salesy", () => {
  it("non-energetic tones instruct low energy and no excitement", () => {
    const instruction = styleInstruction(resolvePace("slow"), resolveTone("calm"));
    expect(instruction).toMatch(/slowly/);
    expect(instruction).toMatch(/keep your energy low/);
    expect(instruction).toMatch(/Do not sound excited/);
  });

  it("energetic tone still prohibits shouting and selling", () => {
    const instruction = styleInstruction(resolvePace("brisk"), resolveTone("energetic"));
    expect(instruction).toMatch(/never shout/);
    expect(instruction).toMatch(/never sell/);
  });

  it("every instruction ends each line with settling pitch and a pause", () => {
    for (const p of PACES) {
      for (const t of TONES) {
        const instr = styleInstruction(p, t);
        expect(instr).toMatch(/pitch settle/);
        expect(instr).toMatch(/pause/);
      }
    }
  });
});

// =========================================================================
// AC-5  Script writer prompt asks for short, present-tense lines
// =========================================================================
describe("AC-5: Script writer prompt asks for short, present-tense, non-salesy lines", () => {
  it("system prompt requires present tense", () => {
    expect(WRITER_SYSTEM).toMatch(/present tense/);
  });

  it("system prompt requires short lines (3 to 9 words)", () => {
    expect(WRITER_SYSTEM).toMatch(/3 to 9 words/);
  });

  it("system prompt requires repetition of a key sentence", () => {
    expect(WRITER_SYSTEM).toMatch(/Repeat one short/);
  });

  it("system prompt bans exclamation marks", () => {
    expect(WRITER_SYSTEM).toMatch(/no exclamation marks/);
  });
});

// =========================================================================
// AC-6  Long sentences are split into phrases of at most maxWords
// =========================================================================
describe("AC-6: Long sentences are split at natural points, no phrase over maxWords", () => {
  it("a short sentence passes through unchanged", () => {
    expect(splitPhrase("You are calm.")).toEqual(["You are calm."]);
  });

  it("a sentence over maxWords is split, every phrase within the limit", () => {
    const long =
      "You feel the warmth of the sunlight on your face and the gentle sound of waves and the smell of salt in the air.";
    const parts = splitPhrase(long, PAUSE_DEFAULTS.maxWords);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) {
      expect(p.replace(/[.,!?]+$/, "").split(/\s+/).length).toBeLessThanOrEqual(PAUSE_DEFAULTS.maxWords);
    }
  });

  it("splits at commas, 'and', 'while', 'as', 'then'", () => {
    const comma = "You feel the heavy blanket on your legs, and the warm mug in your hands.";
    expect(splitPhrase(comma, PAUSE_DEFAULTS.maxWords).length).toBeGreaterThan(1);

    const conj = "You breathe slowly while the tide comes in and the sky turns pale.";
    expect(splitPhrase(conj, PAUSE_DEFAULTS.maxWords).length).toBeGreaterThan(1);
  });
});

// =========================================================================
// AC-7  Pauses sit between affirmations: phrase < sentence < refrain
// =========================================================================
describe("AC-7: Pauses sit between affirmations with correct hierarchy", () => {
  it("pause config has phrase < sentence < refrain", () => {
    expect(pauseConfig.phraseMs).toBeLessThan(pauseConfig.sentenceMs);
    expect(pauseConfig.sentenceMs).toBeLessThan(pauseConfig.refrainMs);
  });

  it("segmentsToPausedLines emits phraseMs between split phrases", () => {
    const long = "You feel the heavy blanket on your legs, and the warm mug in your hands.";
    const segs = segmentLines([long]);
    const { pauseMsPerGap } = segmentsToPausedLines(segs);
    // segmentsToPausedLines already drops the last segment's pause; every emitted gap is a phrase gap.
    expect(pauseMsPerGap.length).toBeGreaterThanOrEqual(1);
    expect(pauseMsPerGap.every((ms) => ms === PAUSE_DEFAULTS.phraseMs)).toBe(true);
  });

  it("segmentsToPausedLines emits sentenceMs between whole sentences", () => {
    const segs = segmentLines(["You are calm.", "It is done."]);
    const { pauseMsPerGap } = segmentsToPausedLines(segs);
    expect(pauseMsPerGap).toEqual([PAUSE_DEFAULTS.sentenceMs]);
  });

  it("segmentsToPausedLines emits refrainMs before the refrain", () => {
    // tailCount=1 → "Thank you." is the refrain (index 2); "It is done." is isLastBeforeRefrain.
    // pauseAfter for "It is done." is set to "refrain", so pauseMsPerGap[1] = refrainMs.
    const segs = segmentLines(["You are calm.", "It is done.", "Thank you."], 1);
    const { pauseMsPerGap } = segmentsToPausedLines(segs);
    expect(pauseMsPerGap[1]).toBe(PAUSE_DEFAULTS.refrainMs);
  });
});

// =========================================================================
// AC-8  Very slow and sleep are each calmer than their alternatives
// =========================================================================
describe("AC-8: Very-slow and sleep are each calmer/slower than alternatives", () => {
  it("very-slow has lower speed and longer pauses than slow", () => {
    const calm = resolveTone("calm");
    expect(speedFor(resolvePace("very-slow"), calm)).toBeLessThan(speedFor(resolvePace("slow"), calm));
    expect(pauseFor(resolvePace("very-slow"), calm)).toBeGreaterThan(pauseFor(resolvePace("slow"), calm));
  });

  it("sleep tone has longer pauses than calm tone at the same pace", () => {
    const slow = resolvePace("slow");
    expect(pauseFor(slow, resolveTone("sleep"))).toBeGreaterThan(pauseFor(slow, resolveTone("calm")));
  });
});

// =========================================================================
// AC-9  Silence is stitched correctly between PCM pieces
// =========================================================================
describe("AC-9: Silence is stitched between PCM affirmation lines", () => {
  it("stitchPcm joins pieces with silence between, not after the last", () => {
    const a = new Uint8Array([1, 1]).buffer;
    const b = new Uint8Array([2, 2, 2, 2]).buffer;
    // stitchPcm's second arg is pauseBytes (raw bytes, not ms). 6 bytes → 6 zero bytes.
    const out = new Uint8Array(stitchPcm([a, b], 6));
    expect([...out]).toEqual([1, 1, 0, 0, 0, 0, 0, 0, 2, 2, 2, 2]);
  });

  it("a single piece has no trailing silence", () => {
    const a = new Uint8Array([1, 1]).buffer;
    expect(stitchPcm([a], 100).byteLength).toBe(2);
  });

  it("silenceBytes sizes silence as 16-bit mono samples", () => {
    expect(silenceBytes(1000, 22050)).toBe(44100);
    expect(silenceBytes(0, 22050)).toBe(0);
  });
});

// =========================================================================
// AC-10  Pauses shrink gracefully when file size limit is reached
// =========================================================================
describe("AC-10: Pauses shrink to fit the response size limit", () => {
  it("keeps the pause when the file fits", () => {
    expect(fitPause({ pauseMs: 1500, gaps: 10, speechBytes: 1_000_000, rate: 22050 })).toBe(1500);
  });

  it("shrinks pauses to stay under the limit", () => {
    const ms = fitPause({ pauseMs: 4000, gaps: 11, speechBytes: 2_500_000, rate: 22050 });
    expect(ms).toBeLessThan(4000);
    expect(ms).toBeGreaterThan(0);
  });

  it("drops pauses to 0 rather than exceed the limit", () => {
    // 50-byte budget across 11 gaps ≈ 4.5 bytes/gap → ~0.1 ms per gap, which rounds to 0.
    expect(fitPause({ pauseMs: 4000, gaps: 11, speechBytes: MAX_AUDIO_BYTES - 50, rate: 22050 })).toBe(0);
  });
});

// =========================================================================
// AC-11  Speed and cadence user controls exist and map to delivery presets
// =========================================================================
describe("AC-11: Speed and cadence user controls map to delivery presets", () => {
  it("speed options include slower, normal, faster", () => {
    const ids = SPEED_OPTIONS.map((s) => s.id);
    expect(ids).toContain("slower");
    expect(ids).toContain("normal");
    expect(ids).toContain("faster");
  });

  it("cadence options include short, natural, long", () => {
    const ids = CADENCE_OPTIONS.map((c) => c.id);
    expect(ids).toContain("short");
    expect(ids).toContain("natural");
    expect(ids).toContain("long");
  });

  it("default speed is slower, default cadence is natural", () => {
    expect(DEFAULT_SPEED_STEP).toBe("slower");
    expect(DEFAULT_CADENCE_STEP).toBe("natural");
  });

  it("unknown speed/cadence resolves to defaults", () => {
    expect(resolveSpeed("warp").id).toBe("slower");
    expect(resolveCadence("none").id).toBe("natural");
  });

  it("speedStepToPaceId maps correctly to delivery pace ids", () => {
    expect(speedStepToPaceId("faster", "natural")).toBe("brisk");
    expect(speedStepToPaceId("slower", "long")).toBe("very-slow");
    expect(speedStepToPaceId("slower", "natural")).toBe("slow");
    expect(speedStepToPaceId("normal", "natural")).toBe("slow");
  });
});

// =========================================================================
// AC-12  Repetition mode pauses grow from ~3 s to ~6 s between repeats
// =========================================================================
describe("AC-12: Repetition mode has growing pauses between repeats", () => {
  it("gap at start is ~3 s and at end is ~6 s", () => {
    expect(gapAt(0)).toBe(GAP_MS[0]);
    expect(gapAt(1)).toBe(GAP_MS[1]);
    expect(GAP_MS[0]).toBeLessThan(GAP_MS[1]);
  });

  it("gap at midpoint is the average of start and end", () => {
    expect(gapAt(0.5)).toBeCloseTo((GAP_MS[0] + GAP_MS[1]) / 2, 0);
  });

  it("repetition is capped at 10 minutes (Tim decision 2026-11-24)", () => {
    expect(MAX_REPEAT_MINUTES).toBe(10);
    expect(REPEAT_MINUTES).toEqual([0, 1, 3, 5, 10]);
  });

  it("a stored 20 is clamped to 10", () => {
    expect(clampMinutes(20)).toBe(10);
  });
});

// =========================================================================
// AC-13  buildSession produces script → refrain loop → closing in order
// =========================================================================
describe("AC-13: buildSession produces script → refrain loop → closing", () => {
  const rate = 8000;
  const sec = (s: number) => Math.round(s * rate);

  function recording() {
    const parts = [
      { v: 100, s: 2 },
      { v: 200, s: 2 },
      { v: 300, s: 1 },
      { v: 400, s: 1.5 },
    ];
    const pcm = new Int16Array(parts.reduce((n, p) => n + sec(p.s), 0));
    const starts: number[] = [];
    let at = 0;
    for (const p of parts) {
      // Manual share: equivalent to startShares([...sizes], 0) — no inter-part silence here.
      starts.push(at / pcm.length);
      pcm.fill(p.v, at, at + sec(p.s));
      at += sec(p.s);
    }
    // 4 starts for 3 scriptLines: starts[0..1] = script body, starts[2] = closing line (parts[2], value 300).
    // starts[3] = refrain position (parts[3], value 400); buildSession extracts that as `clip` and loops it.
    return { pcm, starts, lines: ["Line one.", "Line two.", "It is done."], refrain: "The house is mine." };
  }

  it("with repetition 1 min, the loop fills about 60 s", () => {
    const r = recording();
    const s = buildSession({ pcm: r.pcm, rate, starts: r.starts, scriptLines: r.lines, refrain: r.refrain, minutes: 1 });
    expect(s).not.toBeNull();
    const loopSamples = s!.pcm.length - s!.script.length;
    expect(loopSamples).toBeGreaterThanOrEqual(sec(60));
  });

  it("with repetition off, gives the script alone (no loop)", () => {
    const r = recording();
    const s = buildSession({ pcm: r.pcm, rate, starts: r.starts, scriptLines: r.lines, refrain: r.refrain, minutes: 0 });
    expect(s).not.toBeNull();
    expect(s!.pcm.length).toBe(s!.script.length);
    expect(s!.repeats).toBe(0);
  });

  it("closing line ('It is done.') is always last", () => {
    const r = recording();
    const s = buildSession({ pcm: r.pcm, rate, starts: r.starts, scriptLines: r.lines, refrain: r.refrain, minutes: 1 });
    expect(s).not.toBeNull();
    expect(s!.lines[s!.lines.length - 1]).toBe("It is done.");
    // closing segment is part 2 (index 2, value 300, 1 s long = 8000 samples at rate 8000)
    const closeStart = Math.round(s!.starts[s!.starts.length - 1] * s!.pcm.length);
    expect(s!.pcm).toBeInstanceOf(Int16Array);
    expect(s!.pcm[closeStart + 10]).toBe(300);
  });
});
