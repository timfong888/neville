// Browser-only: turns a recording with a refrain into a programming-mode
// session (#77): script, the refrain looped with an optional bell, closing.
import { buildSession, parseWav, resample, toWav } from "@/lib/repetition";
import { rmsFrames, speechSegments, type Segment } from "@/lib/music";

let bellCache: Promise<{ rate: number; pcm: Int16Array } | null> | null = null;

/** The bell, fetched once per page. Generated once by scripts/render-bell.py (CC0). */
function bell(): Promise<{ rate: number; pcm: Int16Array } | null> {
  bellCache ??= fetch("/sounds/bell.wav")
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .then((b) => (b ? parseWav(b) : null))
    .catch(() => null);
  return bellCache;
}

export type Composed = {
  url: string;
  lines: string[];
  starts: number[];
  /** The script alone, without the refrain or the loop: what Save keeps. */
  saveUrl: string;
  repeats: number;
  /**
   * Where the voice speaks, measured from the session's own samples. The page
   * uses this instead of decoding the whole session again, which for 20
   * minutes would hold a few hundred MB in one tab.
   */
  speech: Segment[];
};

/** Speech segments from 16-bit PCM, on the same scale as the decoded audio speechOf reads. */
export function speechOfPcm(pcm: Int16Array, rate: number, hop = 0.05): Segment[] {
  const frames = rmsFrames(pcm, rate, hop);
  for (let i = 0; i < frames.length; i++) frames[i] /= 32768;
  return speechSegments(frames, hop);
}

/** Null when the recording cannot be cut apart (not 16-bit WAV, or starts that do not fit). */
export async function composeSession(opts: {
  audio: Blob;
  scriptLines: string[];
  starts: number[];
  refrain: string;
  minutes: number;
  bellOn: boolean;
}): Promise<Composed | null> {
  const wav = parseWav(await opts.audio.arrayBuffer());
  if (!wav) return null;
  const b = opts.bellOn ? await bell() : null;
  const s = buildSession({
    pcm: wav.pcm,
    rate: wav.rate,
    starts: opts.starts,
    scriptLines: opts.scriptLines,
    refrain: opts.refrain,
    minutes: opts.minutes,
    bell: b ? resample(b.pcm, b.rate, wav.rate) : null,
  });
  if (!s) return null;
  return {
    url: URL.createObjectURL(new Blob([toWav(s.pcm, s.rate)], { type: "audio/wav" })),
    lines: s.lines,
    starts: s.starts,
    saveUrl: URL.createObjectURL(new Blob([toWav(s.script, s.rate)], { type: "audio/wav" })),
    repeats: s.repeats,
    speech: speechOfPcm(s.pcm, s.rate),
  };
}

/** Shares of the whole take as shares of the script alone, which `scriptOnly` cuts at `cut`. */
export function trimmedShares(values: number[], count: number, cut: number): number[] {
  if (cut === 0) return new Array(count).fill(0);
  return values.slice(0, count).map((x) => Math.min(1, x / cut));
}

/** The whole take's timing (script lines, then the refrain) as timing for the script alone. */
export function scriptTiming(allStarts: number[], allEnds: number[] | undefined, count: number): { saveStarts: number[]; saveEnds?: number[] } {
  const cut = allStarts[count];
  return {
    saveStarts: trimmedShares(allStarts, count, cut),
    ...(allEnds ? { saveEnds: trimmedShares(allEnds, count, cut) } : {}),
  };
}

/**
 * The audio to keep and the timing that describes it. A programming-mode session
 * keeps the script alone, so it never takes the looped session's timing.
 */
export function savedRecording(made: {
  url: string;
  starts?: number[];
  ends?: number[];
  saveUrl?: string;
  saveStarts?: number[];
  saveEnds?: number[];
}): { url: string; starts?: number[]; ends?: number[] } {
  return made.saveUrl
    ? { url: made.saveUrl, starts: made.saveStarts, ends: made.saveEnds }
    : { url: made.url, starts: made.starts, ends: made.ends };
}

/**
 * The script alone, cut off before the refrain recorded after it, for when the
 * loop cannot be built. Null when the audio cannot be cut (not 16-bit WAV).
 */
export async function scriptOnly(audio: Blob, refrainStart: number): Promise<string | null> {
  const wav = parseWav(await audio.arrayBuffer());
  if (!wav || !(refrainStart > 0 && refrainStart < 1)) return null;
  const end = Math.round(refrainStart * wav.pcm.length);
  return URL.createObjectURL(new Blob([toWav(wav.pcm.subarray(0, end), wav.rate)], { type: "audio/wav" }));
}
