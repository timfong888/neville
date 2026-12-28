// How the affirmation is delivered: pace and tone presets, and the pure helpers
// that turn them into speech parameters and silences. Framework-free: no Next,
// React or browser APIs. The browser sends only a preset id; the server resolves
// it here, so a request cannot choose its own speed, pause or instruction.

export type PaceId = "brisk" | "slow" | "very-slow";
export type ToneId = "energetic" | "calm" | "soft" | "sleep";

export type Pace = {
  id: PaceId;
  label: string;
  /** Shown under the label in Settings. */
  note: string;
  /** Speed for models that take one. 1 is the model's normal pace. */
  speed: number;
  /** Silence between lines, in ms, for voices whose audio can be stitched. */
  pauseMs: number;
  /** Fits "Speak ___" in a style instruction. */
  style: string;
};

export type Tone = {
  id: ToneId;
  label: string;
  note: string;
  /** Multiplies the pace's speed. */
  speedFactor: number;
  /** Multiplies the pace's pause. */
  pauseFactor: number;
  /** A clause for the style instruction sent to models that take one. */
  style: string;
  /** Tells the script writer how the lines should feel. */
  scriptNote: string;
  /** "lifted" for Active: energy up instead of down. */
  energy?: "low" | "lifted";
};

export const PACES: readonly Pace[] = [
  {
    id: "brisk",
    label: "Brisk",
    note: "A natural, forward pace with short pauses. For Active mode.",
    speed: 1.05,
    pauseMs: 900,
    style: "at a brisk, natural pace",
  },
  {
    id: "slow",
    label: "Slow",
    note: "Unhurried, with a short pause after each line.",
    speed: 0.88,
    pauseMs: 1500,
    style: "slowly",
  },
  {
    id: "very-slow",
    label: "Very slow",
    note: "Each line has room to land. Long pauses.",
    speed: 0.75,
    pauseMs: 2600,
    style: "very slowly, with long pauses between phrases",
  },
];

export const TONES: readonly Tone[] = [
  {
    id: "energetic",
    label: "Energetic",
    note: "Grounded and quietly confident, like a calm coach walking beside you.",
    speedFactor: 1,
    pauseFactor: 0.8,
    // Tim's pick (#45): the "bright, encouraging" style read as an ad; this is the coach prompt he approved.
    style:
      "like a steady, quietly confident coach walking beside one person: grounded, warm, low and even in pitch, at a natural conversational pace",
    scriptNote: "Upbeat, confident and forward-moving. Short, strong lines about what you are already doing, as the person who has it. Still calm words, no exclamation marks.",
    energy: "lifted",
  },
  {
    id: "calm",
    label: "Calm",
    note: "Steady and warm, like a guide leading a meditation.",
    speedFactor: 1,
    pauseFactor: 1,
    style: "in a calm, warm, steady voice, like a trusted guide leading a meditation, low in energy and never announcing",
    scriptNote: "Steady, warm and grounded.",
  },
  {
    id: "soft",
    label: "Soft",
    note: "Close and quiet, as if speaking to one person beside you.",
    speedFactor: 0.97,
    pauseFactor: 1.2,
    style: "in a soft, close, intimate voice, almost a whisper, as if speaking quietly to one person beside you",
    scriptNote: "Gentle, close and intimate. Short, quiet lines.",
  },
  {
    id: "sleep",
    label: "Sleep",
    note: "Hushed and drowsy, for winding down at night.",
    speedFactor: 0.92,
    pauseFactor: 1.5,
    style: "in a hushed, drowsy, very gentle voice, as if helping someone drift off to sleep, letting each phrase trail off and settle",
    scriptNote: "Drowsy and restful. Lines about letting go, heaviness, warmth and rest.",
  },
];

export const DEFAULT_PACE_ID: PaceId = "slow";
export const DEFAULT_TONE_ID: ToneId = "calm";

/** The preset for a stored or requested id; an unknown id gives the default. */
export function resolvePace(id: unknown): Pace {
  return PACES.find((p) => p.id === id) ?? PACES.find((p) => p.id === DEFAULT_PACE_ID)!;
}

export function resolveTone(id: unknown): Tone {
  return TONES.find((t) => t.id === id) ?? TONES.find((t) => t.id === DEFAULT_TONE_ID)!;
}

/** Speed to ask the model for. Never so slow it slurs; only Brisk goes past normal, and not by much. */
export function speedFor(pace: Pace, tone: Tone): number {
  const s = Math.round(pace.speed * tone.speedFactor * 100) / 100;
  return Math.min(1.1, Math.max(0.6, s));
}

/** A pause stretched or shortened by the tone, in ms. */
export function tonePause(ms: number, tone: Tone): number {
  return Math.round(ms * tone.pauseFactor);
}

/** Silence between lines, in ms. */
export function pauseFor(pace: Pace, tone: Tone): number {
  return tonePause(pace.pauseMs, tone);
}

/**
 * The style instruction for models that take one apart from the script. It is
 * never part of the spoken text, so it cannot be read aloud.
 */
export function styleInstruction(pace: Pace, tone: Tone): string {
  if (tone.energy === "lifted") {
    return (
      `Speak ${pace.style}, ${tone.style}. ` +
      "Use the present tense. Sound sure, but never shout and never sell: no salesy lift, no announcer voice, no smile in the voice, " +
      "and do not stress single words. Let your pitch settle at the end of each line, and leave a short pause after every line."
    );
  }
  return (
    `Speak ${pace.style}, ${tone.style}. ` +
    "Use the present tense and keep your energy low. Do not sound excited, and do not lean on or stress any word. " +
    "Let your pitch settle at the end of each line, and leave a pause after every line."
  );
}

// ---- Audio: 16-bit mono PCM ----

/** A response may carry about 4.5 MB on Vercel; stay under with room for headers. */
export const MAX_AUDIO_BYTES = 4_000_000;
const WAV_HEADER_BYTES = 44;

/** Silence of `ms` at `rate` Hz, as 16-bit mono PCM. */
export function silenceBytes(ms: number, rate: number): number {
  return Math.max(0, Math.round((rate * ms) / 1000)) * 2;
}

/**
 * The pause to use between `gaps` lines so the finished file fits the size a
 * response may carry. Longer than that and the pauses shrink first, down to
 * none if they must; speech itself is never cut. The size limit is a hard one,
 * so it wins over how long a pause ought to be.
 */
export function fitPause(opts: {
  pauseMs: number;
  gaps: number;
  speechBytes: number;
  rate: number;
  maxBytes?: number;
}): number {
  const { pauseMs, gaps, speechBytes, rate } = opts;
  if (gaps <= 0) return 0;
  const room = (opts.maxBytes ?? MAX_AUDIO_BYTES) - WAV_HEADER_BYTES - speechBytes;
  const want = silenceBytes(pauseMs, rate) * gaps;
  if (want <= room) return pauseMs;
  const msThatFit = ((room / gaps / 2) * 1000) / rate;
  return Math.max(0, Math.floor(msThatFit));
}

/**
 * Scale an array of pause values down proportionally so the total gap fits
 * within the size a response may carry. Returns the original values when they already fit.
 */
export function fitPauses(opts: {
  pauseMsArr: number[];
  speechBytes: number;
  rate: number;
  maxBytes?: number;
}): number[] {
  const { pauseMsArr, speechBytes, rate } = opts;
  const room = (opts.maxBytes ?? MAX_AUDIO_BYTES) - WAV_HEADER_BYTES - speechBytes;
  const totalWant = pauseMsArr.reduce((n, ms) => n + silenceBytes(ms, rate), 0);
  if (totalWant <= 0 || totalWant <= room) return [...pauseMsArr];
  const factor = Math.max(0, room / totalWant);
  return pauseMsArr.map((ms) => Math.max(0, Math.floor(ms * factor)));
}

/** Joins PCM pieces with `pauseBytes` of silence between them. Accepts a uniform value or one value per gap. */
export function stitchPcm(chunks: ArrayBuffer[], pauseBytes: number | number[]): ArrayBuffer {
  const pFor = (i: number) => (typeof pauseBytes === "number" ? pauseBytes : (pauseBytes[i] ?? 0));
  const totalGap = typeof pauseBytes === "number"
    ? Math.max(0, chunks.length - 1) * pauseBytes
    : pauseBytes.reduce((n, b) => n + b, 0);
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0) + totalGap);
  let at = 0;
  chunks.forEach((c, i) => {
    out.set(new Uint8Array(c), at);
    at += c.byteLength + (i < chunks.length - 1 ? pFor(i) : 0);
  });
  return out.buffer;
}

/** Where each piece starts, as a share of the whole, for the read-along. Accepts a uniform pause or one per gap. */
export function startShares(chunkBytes: number[], pauseBytes: number | number[]): number[] {
  const pFor = (i: number) => (typeof pauseBytes === "number" ? pauseBytes : (pauseBytes[i] ?? 0));
  const totalGap = typeof pauseBytes === "number"
    ? Math.max(0, chunkBytes.length - 1) * pauseBytes
    : chunkBytes.slice(0, -1).reduce((n, _, i) => n + pFor(i), 0);
  const total = chunkBytes.reduce((n, b) => n + b, 0) + totalGap;
  if (total <= 0) return chunkBytes.map(() => 0);
  let at = 0;
  return chunkBytes.map((b, i) => {
    const start = at / total;
    at += b + (i < chunkBytes.length - 1 ? pFor(i) : 0);
    return Math.round(start * 10000) / 10000;
  });
}

/** Where each piece's speech ends as a share of the whole (before its trailing pause). Accepts a uniform pause or one per gap. */
export function endShares(chunkBytes: number[], pauseBytes: number | number[]): number[] {
  const pFor = (i: number) => (typeof pauseBytes === "number" ? pauseBytes : (pauseBytes[i] ?? 0));
  const totalGap = typeof pauseBytes === "number"
    ? Math.max(0, chunkBytes.length - 1) * pauseBytes
    : chunkBytes.slice(0, -1).reduce((n, _, i) => n + pFor(i), 0);
  const total = chunkBytes.reduce((n, b) => n + b, 0) + totalGap;
  if (total <= 0) return chunkBytes.map(() => 0);
  let at = 0;
  return chunkBytes.map((b, i) => {
    const end = (at + b) / total;
    at += b + (i < chunkBytes.length - 1 ? pFor(i) : 0);
    return Math.round(end * 10000) / 10000;
  });
}

/** Silent runs in 16-bit mono PCM as [first, end) sample indexes, each at least `minMs` long. */
export function silentRuns(pcm: Int16Array, rate: number, minMs = 250, threshold = 500): Array<[number, number]> {
  const win = Math.max(1, Math.floor(rate * 0.02));
  const out: Array<[number, number]> = [];
  let start = -1;
  for (let i = 0; i < pcm.length; i += win) {
    let peak = 0;
    const end = Math.min(pcm.length, i + win);
    for (let j = i; j < end; j++) {
      const a = Math.abs(pcm[j]);
      if (a > peak) peak = a;
    }
    if (peak < threshold) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      if (((i - start) * 1000) / rate >= minMs) out.push([start, i]);
      start = -1;
    }
  }
  return out;
}

/**
 * Cuts one recording of `lines` lines into one piece per line, at the longest
 * silences: a voice told to pause between lines leaves its longest gaps there.
 * Each cut keeps a little of the silence on both sides so no word is clipped.
 * Null when there are not enough silences to cut at.
 */
export function splitAtPauses(
  pcm: ArrayBuffer,
  rate: number,
  lines: number,
  /** Characters per line, to check the cuts; leave out to skip the check. */
  lineChars?: number[],
): ArrayBuffer[] | null {
  const gaps = lines - 1;
  if (gaps <= 0) return [pcm];
  const samples = new Int16Array(pcm, 0, Math.floor(pcm.byteLength / 2));
  const runs = silentRuns(samples, rate)
    // Ignore leading and trailing silence: they are not between lines.
    .filter(([a, b]) => a > 0 && b < samples.length);
  if (runs.length < gaps) return null;
  const longest = [...runs].sort((x, y) => y[1] - y[0] - (x[1] - x[0])).slice(0, gaps).sort((x, y) => x[0] - y[0]);
  if (!lineChars || lineChars.length !== lines) return cutAt(pcm, rate, longest);
  // With the words per line, each cut is anchored where the words put that
  // line's end, counted in speech time: a DP finds the globally optimal
  // assignment of silences to line boundaries. The pieces are then checked.
  const result = guidedCuts(runs, speechBounds(samples, rate), lineChars);
  if (!result) return null;
  const pieces = cutAt(pcm, rate, result.cuts);
  return piecesFitLines(pieces.map((p) => p.byteLength), lineChars) ? pieces : null;
}

export type AlignedSplit = { pieces: ArrayBuffer[]; lowConfidence: boolean };

/** Cost-to-speechSamples ratio above which alignment is considered low confidence. */
export const LOW_CONFIDENCE_FACTOR = 1.0;

/**
 * Like splitAtPauses but returns confidence information and accepts per-gap pause lengths.
 * Uses pauseMsPerGap (if provided) to distinguish inter-line pauses from inside-line pauses.
 * lowConfidence is true when the best alignment cost exceeds LOW_CONFIDENCE_FACTOR × speechSamples.
 */
export function splitAtPausesEx(
  pcm: ArrayBuffer,
  rate: number,
  lines: number,
  lineChars?: number[],
  pauseMsPerGap?: number[],
): AlignedSplit | null {
  const gaps = lines - 1;
  if (gaps <= 0) return { pieces: [pcm], lowConfidence: false };
  const samples = new Int16Array(pcm, 0, Math.floor(pcm.byteLength / 2));
  const runs = silentRuns(samples, rate).filter(([a, b]) => a > 0 && b < samples.length);
  if (runs.length < gaps) return null;
  if (!lineChars || lineChars.length !== lines) {
    const longest = [...runs].sort((x, y) => y[1] - y[0] - (x[1] - x[0])).slice(0, gaps).sort((x, y) => x[0] - y[0]);
    return { pieces: cutAt(pcm, rate, longest), lowConfidence: false };
  }
  const result = guidedCuts(runs, speechBounds(samples, rate), lineChars, pauseMsPerGap, rate);
  if (!result) return null;
  const { cuts, cost, speechSamples } = result;
  const lowConfidence = speechSamples > 0 && cost > speechSamples * LOW_CONFIDENCE_FACTOR;
  const pieces = cutAt(pcm, rate, cuts);
  if (!piecesFitLines(pieces.map((p) => p.byteLength), lineChars)) return null;
  return { pieces, lowConfidence };
}

/** Cuts `pcm` at the given silences, keeping a little silence on both sides of each cut. */
function cutAt(pcm: ArrayBuffer, rate: number, cuts: Array<[number, number]>): ArrayBuffer[] {
  const tail = Math.floor(rate * 0.12);
  const lead = Math.floor(rate * 0.06);
  const pieces: ArrayBuffer[] = [];
  let from = 0;
  for (const [a, b] of cuts) {
    pieces.push(pcm.slice(from * 2, Math.min(b, a + tail) * 2));
    from = Math.max(a, b - lead);
  }
  pieces.push(pcm.slice(from * 2));
  return pieces;
}

/**
 * Globally optimal assignment of silent runs to line boundaries, using dynamic
 * programming. Each boundary i must use a different run j (strictly increasing
 * order), minimising the total timing cost (distance from expected speech
 * position) plus optional pause-length cost (deviation from requested pause
 * duration). O(gaps × n) with running-min optimisation.
 */
function guidedCuts(
  runs: Array<[number, number]>,
  bounds: [number, number],
  lineChars: number[],
  pauseMsPerGap?: number[],
  rate?: number,
): { cuts: Array<[number, number]>; cost: number; speechSamples: number } | null {
  const gaps = lineChars.length - 1;
  if (gaps <= 0) return { cuts: [], cost: 0, speechSamples: 0 };
  const [first, last] = bounds;
  const inner = runs.filter(([a, b]) => a >= first && b <= last);
  if (inner.length < gaps) return null;
  const silent = inner.reduce((n, [a, b]) => n + (b - a), 0);
  const speechSamples = last - first - silent;
  if (speechSamples <= 0) return null;
  // The absolute sample position where `t` speech samples have been heard since `first`.
  const sampleAt = (t: number): number => {
    let pos = first;
    let heard = 0;
    for (const [a, b] of inner) {
      if (heard + (a - pos) >= t) return pos + (t - heard);
      heard += a - pos;
      pos = b;
    }
    return pos + (t - heard);
  };
  const chars = lineChars.reduce((n, c) => n + c, 0);
  const n = inner.length;
  // Expected speech-sample position for each boundary.
  const expectedT: number[] = [];
  let acc = 0;
  for (let i = 0; i < gaps; i++) {
    acc += lineChars[i];
    expectedT.push((acc / chars) * speechSamples);
  }
  const costOf = (i: number, j: number): number => {
    const [a, b] = inner[j];
    const timingCost = Math.abs((a + b) / 2 - sampleAt(expectedT[i]));
    let pauseCost = 0;
    if (pauseMsPerGap && rate && i < pauseMsPerGap.length) {
      const reqSamples = Math.round((pauseMsPerGap[i] * rate) / 1000);
      pauseCost = Math.abs(b - a - reqSamples);
    }
    return timingCost + pauseCost;
  };
  const INF = Infinity;
  const dp: Float64Array[] = Array.from({ length: gaps }, () => new Float64Array(n).fill(INF));
  const prevIdx: Int32Array[] = Array.from({ length: gaps }, () => new Int32Array(n).fill(-1));
  for (let j = 0; j < n; j++) dp[0][j] = costOf(0, j);
  for (let i = 1; i < gaps; i++) {
    let minCost = INF;
    let minJ = -1;
    for (let j = 0; j < n; j++) {
      if (j > 0 && dp[i - 1][j - 1] < minCost) { minCost = dp[i - 1][j - 1]; minJ = j - 1; }
      if (minCost < INF) { dp[i][j] = minCost + costOf(i, j); prevIdx[i][j] = minJ; }
    }
  }
  let bestJ = -1;
  let bestCost = INF;
  for (let j = gaps - 1; j < n; j++) {
    if (dp[gaps - 1][j] < bestCost) { bestCost = dp[gaps - 1][j]; bestJ = j; }
  }
  if (bestJ < 0) return null;
  const chosen = new Array<number>(gaps);
  chosen[gaps - 1] = bestJ;
  for (let i = gaps - 1; i > 0; i--) chosen[i - 1] = prevIdx[i][chosen[i]];
  if (chosen.some((j) => j < 0)) return null;
  return { cuts: chosen.map((j) => inner[j]), cost: bestCost, speechSamples };
}

/** The first and last sample of sound (not silence) in 16-bit mono PCM, by the same windows as `silentRuns`. */
export function speechBounds(pcm: Int16Array, rate: number, threshold = 500): [number, number] {
  const win = Math.max(1, Math.floor(rate * 0.02));
  const loud = (i: number) => {
    const end = Math.min(pcm.length, i + win);
    for (let j = i; j < end; j++) if (Math.abs(pcm[j]) >= threshold) return true;
    return false;
  };
  let first = 0;
  while (first < pcm.length && !loud(first)) first += win;
  let last = pcm.length;
  while (last > first && !loud(Math.max(first, last - win))) last -= win;
  return first >= pcm.length ? [0, pcm.length] : [first, Math.min(pcm.length, last)];
}

/** True when each piece's share of the audio is roughly its line's share of the characters (0.45x to 2.2x). */
export function piecesFitLines(pieceBytes: number[], lineChars: number[]): boolean {
  const bytes = pieceBytes.reduce((n, b) => n + b, 0);
  const chars = lineChars.reduce((n, c) => n + c, 0);
  if (bytes <= 0 || chars <= 0) return false;
  return pieceBytes.every((b, i) => {
    const ratio = b / bytes / (Math.max(1, lineChars[i]) / chars);
    return ratio >= 0.45 && ratio <= 2.2;
  });
}
