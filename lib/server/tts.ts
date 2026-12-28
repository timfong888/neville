// One place that turns text into audio through OpenRouter. Used by the voice
// bake-off (/api/speak) and by the app itself (/api/manifest).
import "server-only";
import { setTimeout as delay } from "node:timers/promises";
import { MAX_AUDIO_BYTES, endShares, fitPause, fitPauses, silenceBytes, splitAtPausesEx, startShares, stitchPcm } from "@/lib/delivery";
import { normalizePcm16 } from "@/lib/loudness";
import { OPENROUTER } from "@/lib/server/openrouter";
import { noteGeneration } from "@/lib/server/paidCalls";
import { hasModerationMarker, type OpenRouterError } from "@/lib/server/providerModeration";

// Models that only return raw PCM; we wrap it in a WAV header so browsers can play it.
const PCM_ONLY = /^(heygen\/|google\/gemini)/;

// Raw PCM carries no sample rate. Use the one the upstream response states,
// else a per-model default: HeyGen has stated 44.1 kHz, Gemini documents 24 kHz.
function pcmRate(model: string, contentType: string | null): number {
  const stated = Number(/rate=(\d+)/.exec(contentType ?? "")?.[1]);
  if (stated >= 8000 && stated <= 96000) return stated;
  return model.startsWith("heygen/") ? 44100 : 24000;
}

// Per-request text caps, found by the upstream rejecting longer input.
const PER_REQUEST_LIMIT: Record<string, number> = {
  "canopylabs/orpheus": 300,
  "sesame/csm": 200,
};

/** Split at sentence ends into pieces no longer than `limit`; hard-split a sentence only if it must. */
export function splitText(text: string, limit: number): string[] {
  const sentences = text.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [text];
  const out: string[] = [];
  let cur = "";
  const flush = () => {
    if (cur.trim()) out.push(cur.trim());
    cur = "";
  };
  for (let sentence of sentences) {
    if ((cur + sentence).trim().length <= limit) {
      cur += sentence;
      continue;
    }
    flush();
    while (sentence.trim().length > limit) {
      const cut = sentence.lastIndexOf(" ", limit);
      const at = cut > 0 ? cut : limit;
      out.push(sentence.slice(0, at).trim());
      sentence = sentence.slice(at);
    }
    cur = sentence;
  }
  flush();
  return out;
}

function join(chunks: ArrayBuffer[]): ArrayBuffer {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(new Uint8Array(c), at);
    at += c.byteLength;
  }
  return out.buffer;
}

function wav(pcm: ArrayBuffer, rate: number): ArrayBuffer {
  const out = new Uint8Array(44 + pcm.byteLength);
  const v = new DataView(out.buffer);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); v.setUint32(4, 36 + pcm.byteLength, true); str(8, "WAVE"); str(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true);
  v.setUint16(34, 16, true); str(36, "data"); v.setUint32(40, pcm.byteLength, true);
  out.set(new Uint8Array(pcm), 44);
  return out.buffer;
}

/** Halve the sample rate of 16-bit mono PCM by averaging each pair of samples. */
function halve(pcm: ArrayBuffer): ArrayBuffer {
  const src = new DataView(pcm);
  const n = Math.floor(pcm.byteLength / 4);
  const out = new DataView(new ArrayBuffer(n * 2));
  for (let i = 0; i < n; i++) {
    out.setInt16(i * 2, (src.getInt16(i * 4, true) + src.getInt16(i * 4 + 2, true)) >> 1, true);
  }
  return out.buffer;
}

export type Speech =
  | {
      ok: true;
      audio: ArrayBuffer;
      mime: "audio/wav" | "audio/mpeg";
      requests: number;
      ids: string[];
      /** True when the model took the speed we sent; false when it was left out or refused. */
      speedApplied: boolean;
      /** Where each line starts as a share of the whole, when lines were stitched with pauses. */
      starts?: number[];
      /** Where each line's speech ends as a share of the whole, before its trailing pause. Absent for old recordings or MP3. */
      lineEnds?: number[];
      /** The pause actually used between lines, in ms. */
      pauseMs?: number;
      /**
       * True when `starts` are estimated from the text, not measured (an atomic
       * take whose pauses could not be found). Good enough for the read-along,
       * never for cutting the audio.
       */
      startsEstimated?: boolean;
      /**
       * True when the `tail` lines (the refrain) are not in the audio or
       * `starts`: their own recording failed or would not fit. The listener
       * gets the script without the loop.
       */
      tailDropped?: boolean;
      /**
       * Characters in every request sent for this recording: the inline pause
       * tags of a one-request take, a too-long take thrown away before the line
       * by line fallback (#76), and requests retried after a provider error or
       * a dropped connection. A failed request is probably not billed, so this
       * is an upper bound: the cost ledger prices it, and errs high, not low.
       */
      sentChars: number;
    }
  | {
      ok: false;
      status: number;
      message: string;
      /** True when the platform rejected the script rather than timing out or failing. */
      refused?: boolean;
      /**
       * As on success: characters in every request sent before the failure,
       * retries included, as an upper bound; 0 when none was sent. synthesize
       * sets it on every failure; it is optional so other failures fit the type.
       */
      sentChars?: number;
    };

/** Waits before each retry of a line after a provider error; one entry per retry. */
const RETRY_DELAYS_MS = [400, 1200];

/** How many line requests run at once when lines are stitched. */
const LINE_CONCURRENCY = 3;

/** Runs `fn` over `items` with at most `n` in flight, keeping the order of results. */
async function mapLimit<T, R>(
  items: T[],
  n: number,
  fn: (item: T) => Promise<R>,
  /** True for a result that should stop any further items from starting. */
  stop: (r: R) => boolean = () => false,
): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  let halted = false;
  const worker = async () => {
    while (!halted && next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
      if (stop(out[i])) halted = true;
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

/**
 * True only when the platform turned down the script itself, so another voice
 * or another try cannot help. Rate limits, bad keys, unknown voices, timeouts
 * and server errors are operational: the caller may fall back or try again.
 */
export function isContentRefusal(status: number, message: string): boolean {
  if (status === 451) return true;
  // 400, 403 and 422 also report a bad request or an access problem, so the
  // answer has to say that the text was the trouble.
  // Require "content" before ambiguous terms (policy, prohibit, violat) so access-control
  // errors ("prohibited under your subscription", "policy violation: key expired") and
  // parameter errors ("speed parameter is disallowed") are not misclassified.
  if (status === 400 || status === 403 || status === 422)
    return /moderat|safety|flagged|inappropriate|(text|input|content|script).{0,30}(violat|prohibit|polic)/i.test(message);
  return false;
}

type Piece =
  | { ok: true; audio: ArrayBuffer; contentType: string | null; id: string | null }
  | { ok: false; status: number; message: string; refused?: boolean };

/**
 * One piece of speech. An empty voice means the model's own default.
 * `compact` halves 44.1 kHz and higher PCM so a minute of audio stays well
 * under the size a serverless response may carry.
 *
 * Delivery: `speed` is sent to the model; if the model refuses it, the piece is
 * asked again without it. `lines` with `pauseMs` records each line on its own
 * and joins them with silence, for models whose audio is raw PCM. Other models
 * get `text` in one request, where a blank line between sentences is the only
 * pause we can ask for. `timeoutMs` is the budget for the whole call.
 */
export async function synthesize(opts: {
  key: string;
  model: string;
  voice: string;
  text: string;
  lines?: string[];
  pauseMs?: number;
  speed?: number;
  instructions?: string;
  compact?: boolean;
  timeoutMs?: number;
  /** "pcm" voices are recorded line by line and stitched with real silence (config voices.json#format). */
  format?: "pcm" | "mp3";
  /**
   * How many of the last `lines` are extras the app cuts off (the refrain,
   * #77): joined after the body→tail gap from `pauseMsPerGap` when present,
   * and left out when the pauses between the script's lines are fitted to the
   * size limit.
   */
  tail?: number;
  /**
   * Per-gap pause values (ms) for stitched PCM voices. When provided and long
   * enough, replaces the uniform `pauseMs` between body lines. When `tail > 0`,
   * the entry at index `bodyGaps` (the last body line to refrain gap) is also used.
   */
  pauseMsPerGap?: number[];
  /**
   * Gaps to stitch with, in place of `pauseMsPerGap`, which then only guides
   * where an atomic take is cut: changing that could cost a second recording.
   */
  stitchPauseMsPerGap?: number[];
  /** Record `lines` in one request with inline pauses (#76). For voices flagged `atomic`. */
  atomic?: boolean;
  /**
   * Override the response size limit (defaults to MAX_AUDIO_BYTES). Set to a
   * large value for callers that handle oversized audio out-of-band (e.g. Deepen
   * uploads to blob storage). Never set this for Create — it must stay under 4 MB.
   */
  maxBytes?: number;
  /**
   * Bytes to leave free under the response limit when fitting an atomic
   * take's pauses: room for audio joined after it (the closing and refrain).
   */
  reserveBytes?: number;
  /** Called when a metric event occurs. The caller is responsible for idempotent logging. */
  onMetric?: (name: "starts_estimated" | "starts_low_confidence") => void;
}): Promise<Speech> {
  if (opts.atomic && opts.lines && opts.lines.length > 1 && PCM_ONLY.test(opts.model)) {
    const tail = Math.min(Math.max(0, opts.tail ?? 0), opts.lines.length - 2);
    if (tail > 0) return withRecordedTail(opts, tail);
    const started = Date.now();
    const one = await synthesizeAtomic(opts);
    // Too long for one response, and the pauses could not be found to shorten:
    // record line by line instead, where they can be. (When the pauses were
    // found and shortened and it is still too long, the speech alone is too
    // long, and line by line would fail the same way: no second recording.)
    if (!one.ok && !one.refused && one.status === 413 && Date.now() - started < (opts.timeoutMs ?? 55_000) / 2) {
      const again = await synthesize({ ...opts, atomic: false, timeoutMs: (opts.timeoutMs ?? 55_000) - (Date.now() - started) });
      // The first take was recorded and billed in full, so the ledger counts it too.
      const discarded = one.sentChars ?? atomicText(opts.lines).length;
      return again.ok
        ? { ...again, requests: again.requests + 1, sentChars: again.sentChars + discarded }
        : { ...again, sentChars: discarded + (again.sentChars ?? 0) };
    }
    return one;
  }
  const { key, model, voice, text, instructions } = opts;
  const deadline = Date.now() + (opts.timeoutMs ?? 55_000);
  const isPcmVoice = opts.format === "pcm" || PCM_ONLY.test(model);
  const stitch = Boolean(
    opts.lines && opts.lines.length > 1 && ((opts.pauseMs ?? 0) > 0 || opts.pauseMsPerGap) && isPcmVoice,
  );
  // Some models cap the text per request. Longer scripts go sentence by
  // sentence as raw PCM, which can be joined end to end; MP3 files cannot.
  const limit = Object.entries(PER_REQUEST_LIMIT).find(([prefix]) => model.startsWith(prefix))?.[1];
  // Split provider requests within each logical line, then reassemble that line
  // before adding cadence gaps or calculating line timing.
  const lineParts = (stitch ? opts.lines! : [text]).map((line) => limit && line.length > limit ? splitText(line, limit) : [line]);
  const parts = lineParts.flat();
  // Every request sent, retries included (see Speech.sentChars).
  let sentChars = 0;
  const pcm = isPcmVoice || parts.length > 1;
  // 1 is the model's own pace, so it is not sent. Brisk asks for a little faster.
  const wantSpeed = opts.speed && opts.speed >= 0.5 && opts.speed <= 1.2 && opts.speed !== 1 ? opts.speed : undefined;
  let speedRefused = false;
  let speedSent = false;

  const one = async (part: string): Promise<Piece> => {
    for (const withSpeed of wantSpeed && !speedRefused ? [true, false] : [false]) {
      // A provider error (5xx) or a dropped connection is usually brief: HeyGen
      // answers about 1 request in 16 with a 500. A script is recorded line by
      // line, so without a retry one such answer loses the whole recording (#73).
      for (let attempt = 0; ; attempt++) {
        const left = deadline - Date.now();
        if (left < 1000) return { ok: false, status: 504, message: "The voice service did not answer in time." };
        sentChars += part.length;
        let res: Response | null;
        try {
          res = await fetch(`${OPENROUTER}/audio/speech`, {
            method: "POST",
            headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "X-Title": "Neville" },
            body: JSON.stringify({
              model,
              ...(voice ? { voice } : {}),
              ...(instructions ? { instructions } : {}),
              ...(withSpeed ? { speed: wantSpeed } : {}),
              input: part,
              response_format: pcm ? "pcm" : "mp3",
            }),
            signal: AbortSignal.timeout(left),
          });
        } catch {
          res = null;
        }
        if (res) {
          noteGeneration(res.headers.get("X-Generation-Id"));
          const contentType = res.headers.get("content-type");
          if (res.ok && !contentType?.includes("application/json")) {
            // Resolve an interrupted body as a failed piece, so parallel requests
            // still finish and a refusal among them takes precedence.
            let audio: ArrayBuffer;
            try {
              audio = await res.arrayBuffer();
            } catch {
              return { ok: false, status: 502, message: "The voice service did not return audio." };
            }
            if (!audio.byteLength) return { ok: false, status: 502, message: "The voice service did not return audio." };
            if (withSpeed) speedSent = true;
            return { ok: true, audio, contentType, id: res.headers.get("X-Generation-Id") };
          }
          const json: { error?: OpenRouterError } | null = await res.json().catch(() => null);
          const error = json?.error;
          const message = typeof error?.message === "string" ? error.message.slice(0, 300) : "";
          // Check the body before either retry: a refusal cannot be fixed by waiting or removing speed.
          if (hasModerationMarker(error) || isContentRefusal(res.status, message)) {
            return { ok: false, status: res.ok ? 422 : res.status, message: "The voice service could not record this text because of its content.", refused: true };
          }
        }
        const transient = !res || res.status >= 500;
        const wait = RETRY_DELAYS_MS[attempt];
        if (transient && wait !== undefined && deadline - Date.now() >= wait + 2000) {
          await delay(wait);
          continue;
        }
        if (!res) return { ok: false, status: 504, message: "The voice service did not answer in time." };
        // A model that does not know `speed` may answer 400 or 422. Ask again without it.
        if (withSpeed && (res.status === 400 || res.status === 422)) {
          speedRefused = true;
          break;
        }
        return {
          ok: false,
          status: res.status === 402 ? 402 : 502,
          message: res.ok ? "The voice service did not return audio." : `OpenRouter returned ${res.status}.`,
          refused: false,
        };
      }
    }
    return { ok: false, status: 502, message: "The voice service refused the request." };
  };

  // After a failure no new line is started, so no further paid recordings are made
  // for audio that will be thrown away. Lines already in flight finish.
  const pieces: Piece[] = stitch ? await mapLimit(parts, LINE_CONCURRENCY, one, (p) => !p.ok) : [];
  if (!stitch) {
    for (const part of parts) {
      const piece = await one(part);
      pieces.push(piece);
      if (!piece.ok) break;
    }
  }
  // Prefer a content refusal over an operational failure: concurrent in-flight lines may
  // finish after the first failure halts new work; if any returned refused, surface that.
  const failed = pieces.find((p) => p && !p.ok && p.refused) ?? pieces.find((p) => p && !p.ok);
  // Requests already sent (retries included) are still reported for the ledger.
  if (failed && !failed.ok) return { ...failed, sentChars };
  const done = pieces as Extract<Piece, { ok: true }>[];

  const ids = done.map((p) => p.id).filter((x): x is string => Boolean(x));
  const speedApplied = speedSent && !speedRefused;
  let chunks = done.map((p) => p.audio);
  // Non-PCM voices keep the provider's own level: there is no MP3 decoder here.
  // kokoro-af-heart and three Fish voices now request PCM via config/voices.json (#40).
  if (!pcm) return { ok: true, audio: chunks[0], mime: "audio/mpeg", requests: parts.length, sentChars, ids, speedApplied };

  let rate = pcmRate(model, done[0].contentType);
  if (opts.compact && rate >= 44100) {
    chunks = chunks.map(halve);
    rate = rate / 2;
  }
  if (!stitch) {
    // Every PCM voice (Gemini, HeyGen) is brought to the same speech loudness, so tracks match in a playlist.
    const pcmAll = normalizePcm16(chunks.length === 1 ? chunks[0] : join(chunks), rate);
    return { ok: true, audio: wav(pcmAll, rate), mime: "audio/wav", requests: parts.length, sentChars, ids, speedApplied };
  }
  let chunkAt = 0;
  chunks = lineParts.map((line) => {
    const group = chunks.slice(chunkAt, chunkAt + line.length);
    chunkAt += line.length;
    return group.length === 1 ? group[0] : join(group);
  });
  const sizes = chunks.map((c) => c.byteLength);
  const tail = Math.min(Math.max(0, opts.tail ?? 0), chunks.length - 1);
  const body = chunks.slice(0, chunks.length - tail);
  const bodyGaps = body.length - 1;
  const speechBytes = sizes.reduce((n, b) => n + b, 0);
  const maxBytes = (opts.maxBytes ?? MAX_AUDIO_BYTES) - Math.max(0, opts.reserveBytes ?? 0);

  // Per-gap pauses when the caller provided one value per body gap; uniform otherwise.
  let gapBytes: number | number[];
  let tailGapBytes = 0;
  let pauseMs: number;
  const perGap = opts.stitchPauseMsPerGap ?? opts.pauseMsPerGap;
  if (perGap && perGap.length >= bodyGaps) {
    // Include the body→tail gap at index bodyGaps when present and there is a tail.
    const sliceLen = tail > 0 && perGap.length > bodyGaps ? bodyGaps + 1 : bodyGaps;
    const fitted = fitPauses({ pauseMsArr: perGap.slice(0, sliceLen), speechBytes, rate, maxBytes });
    gapBytes = fitted.slice(0, bodyGaps).map((ms) => silenceBytes(ms, rate));
    tailGapBytes = tail > 0 ? silenceBytes(fitted[bodyGaps] ?? 0, rate) : 0;
    pauseMs = fitted.reduce((mx, ms) => Math.max(mx, ms), 0);
  } else {
    pauseMs = fitPause({ pauseMs: opts.pauseMs!, gaps: bodyGaps, speechBytes, rate, maxBytes });
    gapBytes = silenceBytes(pauseMs, rate);
  }

  const joined = tail
    ? join([stitchPcm(body, gapBytes), ...(tailGapBytes > 0 ? [new ArrayBuffer(tailGapBytes)] : []), ...chunks.slice(body.length)])
    : stitchPcm(chunks, gapBytes);
  const audio = wav(normalizePcm16(joined, rate), rate);
  // Too big for a response even with no pauses: say so, rather than send a file Vercel will refuse.
  // When opts.maxBytes is set (Deepen), oversized audio passes through so the caller can upload it.
  if (audio.byteLength > (opts.maxBytes ?? MAX_AUDIO_BYTES)) {
    return { ok: false, status: 502, message: "The recording came out too long to send.", sentChars };
  }
  return {
    ok: true,
    audio,
    mime: "audio/wav",
    requests: parts.length,
    sentChars,
    ids,
    speedApplied,
    starts: tail ? tailStarts(sizes, body.length, gapBytes, tailGapBytes) : startShares(sizes, gapBytes),
    lineEnds: tail ? tailEnds(sizes, body.length, gapBytes, tailGapBytes) : endShares(sizes, gapBytes),
    pauseMs,
  };
}

/** Line starts when the first `bodyCount` pieces have `gap` bytes between them, then `tailGap` before the rest. */
function tailStarts(sizes: number[], bodyCount: number, gap: number | number[], tailGap = 0): number[] {
  const pFor = (i: number) => (typeof gap === "number" ? gap : (gap[i] ?? 0));
  const totalGap = typeof gap === "number"
    ? Math.max(0, bodyCount - 1) * gap
    : (gap as number[]).slice(0, bodyCount - 1).reduce((n, b) => n + b, 0);
  const total = sizes.reduce((n, b) => n + b, 0) + totalGap + tailGap;
  let at = 0;
  return sizes.map((b, i) => {
    const start = Math.round((at / total) * 10000) / 10000;
    at += b + (i < bodyCount - 1 ? pFor(i) : i === bodyCount - 1 ? tailGap : 0);
    return start;
  });
}

/** Line ends (speech end before trailing pause) when the first `bodyCount` pieces have `gap` bytes between them, then `tailGap` before the rest. */
function tailEnds(sizes: number[], bodyCount: number, gap: number | number[], tailGap = 0): number[] {
  const pFor = (i: number) => (typeof gap === "number" ? gap : (gap[i] ?? 0));
  const totalGap = typeof gap === "number"
    ? Math.max(0, bodyCount - 1) * gap
    : (gap as number[]).slice(0, bodyCount - 1).reduce((n, b) => n + b, 0);
  const total = sizes.reduce((n, b) => n + b, 0) + totalGap + tailGap;
  let at = 0;
  return sizes.map((b, i) => {
    const end = Math.round(((at + b) / total) * 10000) / 10000;
    at += b + (i < bodyCount - 1 ? pFor(i) : i === bodyCount - 1 ? tailGap : 0);
    return end;
  });
}

/** The pause written between lines in an atomic request. Gemini honours it and does not speak it. */
export const INLINE_PAUSE = "[pause]";

/** The text of an atomic request: every line, with a pause written between them. */
export function atomicText(lines: string[]): string {
  return lines.map((l) => l.trim()).join(` ${INLINE_PAUSE} `);
}

/** PCM bytes in a WAV take (after its 44-byte header). */
const a0 = (x: Extract<Speech, { ok: true }>) => x.audio.byteLength - 44;

/**
 * An atomic voice with extra lines after the script (the refrain, #77). The
 * loop is built by cutting the recording at the closing's start and the
 * refrain's start, so both must be exact; a single take's starts may only be
 * estimated. So the script before the closing is recorded in one take, and
 * the closing and the refrain each in a short request of their own, all at
 * once. They are joined with the pace's pause before the closing and none
 * before the refrain, and both cut points are then measured, never guessed.
 * If only the refrain fails, the script is kept without it (`tailDropped`).
 */
async function withRecordedTail(opts: Parameters<typeof synthesize>[0], tail: number): Promise<Speech> {
  const lines = opts.lines!;
  const scriptLines = lines.slice(0, lines.length - tail);
  const body = scriptLines.slice(0, -1);
  const extra = lines.slice(scriptLines.length).join(" ").trim();
  // Too short for a take of its own: record every line on its own instead.
  if (body.length < 2) {
    if (extra) return synthesize({ ...opts, atomic: false });
    const script = await synthesize({ ...opts, atomic: false, lines: scriptLines, text: scriptLines.join("\n\n"), tail: 0 });
    return script.ok ? { ...script, tailDropped: true } : script;
  }
  const closing = scriptLines[scriptLines.length - 1];
  const single = (text: string) => synthesize({ ...opts, atomic: false, text, lines: undefined, pauseMs: 0, tail: 0 });
  const [first, end, refrain] = await Promise.all([
    // The body's pauses leave room for the pause before the closing and for
    // the closing and refrain themselves (a generous 8 s of speech at 24 kHz).
    synthesize({ ...opts, lines: body, tail: 0, reserveBytes: silenceBytes(opts.pauseMs ?? 0, 24000) + 24000 * 2 * 8 }),
    single(closing),
    extra ? single(extra) : undefined,
  ]);
  const sent = (first.sentChars ?? 0) + (end.sentChars ?? 0) + (refrain?.sentChars ?? 0);
  // Refusals, including on the optional refrain, take precedence over other failures.
  const refused = [first, end, refrain].find((r) => r && !r.ok && r.refused);
  if (refused && !refused.ok) return { ...refused, sentChars: sent };
  if (!first.ok) return { ...first, sentChars: sent };
  if (!end.ok) return { ...end, sentChars: sent };
  const rate = new DataView(first.audio).getUint32(24, true);
  const sameRate = (x: Extract<Speech, { ok: true }>) => x.mime === "audio/wav" && new DataView(x.audio).getUint32(24, true) === rate;
  if (first.mime !== "audio/wav" || !sameRate(end)) {
    return { ok: false, status: 502, message: "The recording could not be put together.", sentChars: sent };
  }
  const a = first.audio.slice(44);
  const c = end.audio.slice(44);
  // The pause before the closing, as between the body's lines; shortened only
  // if the joined script would not otherwise fit in one response.
  const tailMaxBytes = opts.maxBytes ?? MAX_AUDIO_BYTES;
  const room = tailMaxBytes - 44 - a0(first) - (end.audio.byteLength - 44);
  const pauseMs = Math.min(first.pauseMs ?? opts.pauseMs ?? 0, Math.max(0, Math.floor((room / 2 / rate) * 1000)));
  const gap = new ArrayBuffer(silenceBytes(pauseMs, rate));
  const r = refrain?.ok && a0(refrain) > 0 && sameRate(refrain) ? refrain.audio.slice(44) : null;
  let audio = wav(join(r ? [a, gap, c, r] : [a, gap, c]), rate);
  let dropped = r === null;
  if (audio.byteLength > tailMaxBytes && r) {
    audio = wav(join([a, gap, c]), rate);
    dropped = true;
  }
  if (audio.byteLength > tailMaxBytes) {
    return { ok: false, status: 502, message: "The recording came out too long to send.", sentChars: sent };
  }
  const total = a.byteLength + gap.byteLength + c.byteLength + (dropped ? 0 : (r?.byteLength ?? 0));
  const at = (bytes: number) => Math.round((bytes / total) * 10000) / 10000;
  const starts = [
    ...(first.starts ?? [0]).map((x) => at(x * a.byteLength)),
    at(a.byteLength + gap.byteLength),
    ...(dropped ? [] : [at(a.byteLength + gap.byteLength + c.byteLength)]),
  ];
  const lineEnds = first.lineEnds
    ? [
        ...first.lineEnds.map((x) => at(x * a.byteLength)),
        at(a.byteLength + gap.byteLength + c.byteLength),
        ...(dropped ? [] : [at(total)]),
      ]
    : undefined;
  return {
    ...first,
    audio,
    requests: first.requests + end.requests + (refrain?.ok ? refrain.requests : extra ? 1 : 0),
    ids: [...first.ids, ...end.ids, ...(refrain?.ok ? refrain.ids : [])],
    sentChars: sent,
    starts,
    ...(lineEnds ? { lineEnds } : {}),
    pauseMs,
    startsEstimated: first.startsEstimated,
    ...(dropped ? { tailDropped: true } : {}),
  };
}

/**
 * Where each line starts as a share of the whole, estimated for audio recorded
 * in one piece: speech time in proportion to characters, plus a fixed pause
 * between lines. Good to about a second, enough for the read-along highlight.
 */
export function estimateStarts(lines: string[], durationS: number, pauseS = 1.8): number[] {
  const chars = lines.map((l) => Math.max(1, l.length));
  const total = chars.reduce((n, c) => n + c, 0);
  const gaps = lines.length - 1;
  const perChar = (durationS - gaps * pauseS) / total;
  const out: number[] = [];
  let t = 0;
  for (let i = 0; i < lines.length; i++) {
    out.push(durationS > 0 ? Math.min(1, t / durationS) : 0);
    t += perChar > 0 ? chars[i] * perChar + pauseS : (chars[i] / total) * durationS;
  }
  return out;
}

/**
 * The whole script in one request: one failure point, retried by `synthesize`
 * as a whole. The voice is told to pause between lines; those pauses are then
 * found and set to the pace's own length, so the delivery matches the line by
 * line recordings, and each line's start is known exactly.
 */
async function synthesizeAtomic(opts: Parameters<typeof synthesize>[0]): Promise<Speech> {
  const lines = opts.lines!;
  const out = await synthesize({ ...opts, atomic: false, text: atomicText(lines), lines: undefined, pauseMs: 0 });
  if (!out.ok) return out;
  // WAV: 44-byte header, 16-bit mono.
  const rate = new DataView(out.audio).getUint32(24, true) || 24000;
  const pcm = out.audio.slice(44);
  const aligned = splitAtPausesEx(pcm, rate, lines.length, lines.map((l) => l.length), opts.pauseMsPerGap);
  if (aligned?.lowConfidence) {
    opts.onMetric?.("starts_low_confidence");
    return { ok: false, status: 413, message: "The recording came out too long to send in one piece.", sentChars: out.sentChars };
  }
  const pieces = aligned?.pieces ?? null;
  if (!pieces) {
    // Kept with its own pauses, it must also leave the room reserved for what
    // is joined after it; if not, line by line can shorten the pauses.
    if (out.audio.byteLength > (opts.maxBytes ?? MAX_AUDIO_BYTES) - Math.max(0, opts.reserveBytes ?? 0)) {
      return { ok: false, status: 413, message: "The recording came out too long to send in one piece.", sentChars: out.sentChars };
    }
    opts.onMetric?.("starts_estimated");
    return { ...out, starts: estimateStarts(lines, (out.audio.byteLength - 44) / 2 / rate), startsEstimated: true };
  }
  const sizes = pieces.map((p) => p.byteLength);
  const pauseMs = fitPause({
    pauseMs: opts.pauseMs ?? 0,
    gaps: pieces.length - 1,
    speechBytes: sizes.reduce((n, b) => n + b, 0),
    rate,
    maxBytes: (opts.maxBytes ?? MAX_AUDIO_BYTES) - Math.max(0, opts.reserveBytes ?? 0),
  });
  const gap = silenceBytes(pauseMs, rate);
  const audio = wav(stitchPcm(pieces, gap), rate);
  if (audio.byteLength > (opts.maxBytes ?? MAX_AUDIO_BYTES)) {
    return { ok: false, status: 502, message: "The recording came out too long to send.", sentChars: out.sentChars };
  }
  return { ...out, audio, starts: startShares(sizes, gap), lineEnds: endShares(sizes, gap), pauseMs };
}
