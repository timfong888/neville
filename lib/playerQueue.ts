// Framework-free: no Next, React or browser APIs. The Player's session for one
// saved item (#122): the recording, then the recording again for the chosen
// minutes, with silence and an optional bell between plays.
//
// The session is a flat list of clips. Nothing waits on a timer between clips,
// so it keeps going with the phone locked.
import { bell, wavFromPcm } from "@/lib/refrain";

/** Default silence between two plays of the recording. */
export const GAP_MS = 4000;
export const GAP_RATE = 22050;
/** Silence before the bell starts (ms). AT-1: ≥ 400 ms. */
export const PRE_BELL_MS = 500;
/** Used when the player cannot tell how long the recording is. */
export const FALLBACK_VOICE_SECONDS = 30;
/** A very short recording must not make a queue of hundreds of clips. */
export const MAX_REPEATS = 120;

/** How many times the recording plays again after the first play. */
export function repeatsFor(voiceSeconds: number, minutes: number, gapMs = GAP_MS): number {
  if (!(minutes > 0)) return 0;
  const voice = Number.isFinite(voiceSeconds) && voiceSeconds > 0 ? voiceSeconds : FALLBACK_VOICE_SECONDS;
  const round = voice + gapMs / 1000;
  return Math.min(MAX_REPEATS, Math.max(1, Math.ceil((minutes * 60) / round)));
}

/**
 * The gap clip as a WAV file.
 * Shape: PRE_BELL_MS silence | bell (lower gain, 15 ms soft attack, natural decay) | silence to fill gapMs.
 * The first and last 25 ms ramp to zero at clip joins so there is no click (AT-2).
 * Pass `rate` matching the voice clip (AT-5); channels are always mono.
 */
export function gapClip(bellOn: boolean, gapMs = GAP_MS, rate = GAP_RATE): Uint8Array {
  const totalSamples = Math.max(1, Math.round((rate * gapMs) / 1000));
  const pcm = new Int16Array(totalSamples);

  if (bellOn) {
    // Bell at gain 0.25 (lower than refrain.ts default of 0.4).
    const rawBell = bell(rate, 1800, 523.25, 0.25);
    // Extend the soft attack from the bell's built-in 4 ms to 15 ms.
    const attackSamples = Math.round(rate * 0.015);
    for (let i = 0; i < Math.min(attackSamples, rawBell.length); i++) {
      rawBell[i] = Math.round(rawBell[i] * (i / attackSamples));
    }
    const preSamples = Math.round((rate * PRE_BELL_MS) / 1000);
    const startAt = Math.min(preSamples, totalSamples);
    pcm.set(rawBell.subarray(0, Math.min(rawBell.length, totalSamples - startAt)), startAt);
  }

  // 25 ms edge fades at join boundaries: forces the first and last samples to zero
  // so the transition between voice and gap clips has no step (AT-2).
  const fadeSamples = Math.round((rate * 0.025));
  for (let i = 0; i < Math.min(fadeSamples, pcm.length); i++) {
    pcm[i] = Math.round(pcm[i] * (i / fadeSamples));
  }
  for (let i = 0; i < Math.min(fadeSamples, pcm.length); i++) {
    const j = pcm.length - 1 - i;
    pcm[j] = Math.round(pcm[j] * (i / fadeSamples));
  }

  return wavFromPcm(pcm, rate);
}

/** The clips in play order: voice, gap, voice, ... ending on the voice. */
export function buildQueue<T>(voice: T, gap: T, repeats: number): T[] {
  const out: T[] = [voice];
  for (let i = 0; i < Math.max(0, repeats); i++) out.push(gap, voice);
  return out;
}

/** Which play of the recording a queue position belongs to (1 is the first), and whether it is the gap after it. */
export function roundAt(index: number): { round: number; inGap: boolean } {
  const i = Math.max(0, index);
  return { round: Math.floor(i / 2) + 1, inGap: i % 2 === 1 };
}
