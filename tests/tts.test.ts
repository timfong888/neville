import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// A stand-in for OpenRouter on this machine: no network, no spend.
vi.mock("server-only", () => ({}));

let server: Server;
const seen: Array<Record<string, unknown>> = [];
let refuseSpeed = false;
let failOn: string | null = null;
/** How many more times a request for `failOn` gets a 500 before it succeeds. */
let failTimes = Infinity;
let failStatus = 500;
let failMessage = "boom";
/** A request for this input is immediately refused with a 403 content-moderation response. */
let refuseOn: string | null = null;
/** A request for this input gets 4.2 MB of silence back: too long for one response. */
let bigOn: string | null = null;
/** When set, an atomic request gets speech back: 0.6 s of tone per line with 0.8 s of silence between. */
let voicedAtomic = false;
/** With voicedAtomic: the silence after each line but the last, in ms; default 800 each. */
let atomicGapsMs: number[] | null = null;
/** Delay before an atomic request is answered, in ms. */
let atomicDelayMs = 0;
/** Hold selected requests until all are in flight, without timing assumptions. */
let requestBarrier: ((input: string) => Promise<void>) | null = null;

function concurrentRequests(inputs: string[]) {
  const pending = new Set(inputs);
  const { promise: ready, resolve: release } = Promise.withResolvers<void>();
  return async (input: string) => {
    if (!pending.delete(input)) return;
    if (pending.size === 0) release();
    await ready;
  };
}

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", async () => {
      const body = JSON.parse(raw);
      if (atomicDelayMs && String(body.input).includes("[pause]")) await new Promise((r) => setTimeout(r, atomicDelayMs));
      seen.push(body);
      await requestBarrier?.(String(body.input));
      if (refuseOn && body.input === refuseOn) {
        res.writeHead(403, { "Content-Type": "application/json" }).end(JSON.stringify({ error: { message: "Your input was flagged by moderation." } }));
        return;
      }
      if (failOn && body.input === failOn && failTimes > 0) {
        failTimes--;
        res.writeHead(failStatus, { "Content-Type": "application/json" }).end(JSON.stringify({ error: { message: failMessage } }));
        return;
      }
      if (refuseSpeed && "speed" in body) {
        res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: { message: "unknown field speed" } }));
        return;
      }
      if (bigOn && body.input === bigOn) {
        res.writeHead(200, { "Content-Type": "audio/pcm;rate=24000" }).end(Buffer.alloc(4_200_000));
        return;
      }
      if (voicedAtomic && String(body.input).includes("[pause]")) {
        const rate = 24000;
        const parts = String(body.input).split(" [pause] ");
        const tone = Math.round(rate * 0.6);
        const gaps = parts.slice(1).map((_, k) => Math.round((rate * (atomicGapsMs?.[k] ?? 800)) / 1000));
        const pcm = new Int16Array(parts.length * tone + gaps.reduce((n, g) => n + g, 0));
        let at = 0;
        parts.forEach((_, k) => {
          for (let i = 0; i < tone; i++) pcm[at + i] = Math.round(8000 * Math.sin((2 * Math.PI * 220 * i) / rate));
          at += tone + (gaps[k] ?? 0);
        });
        res.writeHead(200, { "Content-Type": "audio/pcm;rate=24000" }).end(Buffer.from(pcm.buffer));
        return;
      }
      if (voicedAtomic && body.response_format === "pcm") {
        // A plain line from the same voice: 0.6 s of tone at the same 24 kHz.
        const rate = 24000;
        const pcm = new Int16Array(Math.round(rate * 0.6));
        for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(8000 * Math.sin((2 * Math.PI * 220 * i) / rate));
        res.writeHead(200, { "Content-Type": "audio/pcm;rate=24000" }).end(Buffer.from(pcm.buffer));
        return;
      }
      // 0.5 s of 44.1 kHz 16-bit mono PCM for PCM requests; a few bytes for MP3.
      const bytes = body.response_format === "pcm" ? Buffer.alloc(44100) : Buffer.from("ID3");
      res.writeHead(200, { "Content-Type": "audio/pcm;rate=44100", "X-Generation-Id": `g${seen.length}` }).end(bytes);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

async function load() {
  vi.resetModules();
  seen.length = 0;
  return (await import("@/lib/server/tts")).synthesize;
}

const lines = ["Breathe in.", "You are calm.", "It is done."];

describe("synthesize with pauses", () => {
  it("records each line on its own and puts silence between them for PCM voices", async () => {
    const synthesize = await load();
    const out = await synthesize({
      key: "k", model: "heygen/heygen-voice-1-turbo", voice: "nadine",
      text: lines.join("\n\n"), lines, pauseMs: 1000, speed: 0.85, compact: true,
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(seen).toHaveLength(3);
    expect(seen.map((b) => b.input)).toEqual(lines);
    expect(seen.every((b) => b.speed === 0.85)).toBe(true);
    // 3 x 0.5 s of speech, compacted to 22.05 kHz, plus 2 pauses of 1 s.
    expect(out.audio.byteLength).toBe(44 + 3 * 22050 + 2 * 44100);
    expect(out.speedApplied).toBe(true);
    expect(out.pauseMs).toBe(1000);
    expect(out.starts).toHaveLength(3);
    expect(out.starts![0]).toBe(0);
    expect(out.starts![1]).toBeGreaterThan(out.starts![0]);
  });

  it("asks again without speed when the model refuses it", async () => {
    refuseSpeed = true;
    const synthesize = await load();
    const out = await synthesize({
      key: "k", model: "heygen/heygen-voice-1-turbo", voice: "nadine",
      text: lines.join("\n\n"), lines, pauseMs: 500, speed: 0.8, compact: true,
    });
    refuseSpeed = false;
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.speedApplied).toBe(false);
    // The refused tries are not billed; the lines that went through carry no speed.
    expect(seen.filter((b) => !("speed" in b))).toHaveLength(3);
  });

  it("sends the script in one request to a voice that has no format set (MP3 path)", async () => {
    const synthesize = await load();
    // A model with no format field: not in PCM_ONLY and no opts.format → MP3.
    const out = await synthesize({
      key: "k", model: "mistralai/voxtral-mini-tts-3-0", voice: "voice-3150",
      text: lines.join("\n\n"), lines, pauseMs: 1000, speed: 0.85,
    });
    expect(out.ok && out.mime).toBe("audio/mpeg");
    expect(seen).toHaveLength(1);
    expect(seen[0].input).toBe(lines.join("\n\n"));
    // Not normalised: MP3 comes back byte for byte.
    expect(out.ok && Buffer.from(out.audio).toString()).toBe("ID3");
    // MP3 responses never carry a starts array — clients rely on this contract.
    expect(out.ok ? out.starts : "skip").toBeUndefined();
  });

  it("gives up after a line fails three times", async () => {
    failOn = "Breathe in.";
    const synthesize = await load();
    const many = ["Breathe in.", ...Array.from({ length: 8 }, (_, i) => `Line ${i}.`)];
    const out = await synthesize({
      key: "k", model: "heygen/heygen-voice-1-turbo", voice: "nadine",
      text: many.join("\n\n"), lines: many, pauseMs: 500,
    });
    failOn = null;
    expect(out.ok).toBe(false);
    // The failing line is tried 3 times (2 retries) before the recording gives
    // up. Other lines go on while it is retried, since the retry may succeed;
    // no line is asked for twice except the failing one.
    expect(seen.filter((b) => b.input === "Breathe in.")).toHaveLength(3);
    expect(seen.length).toBeLessThanOrEqual(many.length + 2);
  });

  it("retries a line once the provider has a brief error, and records the whole script", async () => {
    failOn = "You are calm.";
    failTimes = 1;
    const synthesize = await load();
    const out = await synthesize({
      key: "k", model: "heygen/heygen-voice-1-turbo", voice: "nadine",
      text: lines.join("\n\n"), lines, pauseMs: 500,
    });
    failOn = null;
    failTimes = Infinity;
    expect(out.ok).toBe(true);
    expect(seen.filter((b) => b.input === "You are calm.")).toHaveLength(2);
  });

  it("does not retry a platform refusal and marks it as final", async () => {
    failOn = "You are calm.";
    failStatus = 403;
    failMessage = "Your input was flagged by moderation.";
    const synthesize = await load();
    const out = await synthesize({
      key: "k", model: "heygen/heygen-voice-1-turbo", voice: "nadine",
      text: lines.join("\n\n"), lines, pauseMs: 500,
    });
    failOn = null;
    failStatus = 500;
    failMessage = "boom";
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.refused).toBe(true);
    expect(seen.filter((b) => b.input === "You are calm.")).toHaveLength(1);
  });

  it("sends no speed when none is asked for", async () => {
    const synthesize = await load();
    await synthesize({ key: "k", model: "hexgrad/kokoro-82m", voice: "af_heart", text: "Hello." });
    expect(seen[0]).not.toHaveProperty("speed");
  });
});

describe("a refrain recorded after the script (#77)", () => {
  it("follows the last line with no pause, and does not count as a gap", async () => {
    const synthesize = await load();
    const withRefrain = [...lines, "The house is yours."];
    const out = await synthesize({
      key: "k", model: "heygen/heygen-voice-1-turbo", voice: "nadine",
      text: "", lines: withRefrain, pauseMs: 1000, compact: true, tail: 1,
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    // 4 x 0.5 s of speech at 22.05 kHz, and pauses only between the 3 script lines.
    expect(out.audio.byteLength).toBe(44 + 4 * 22050 + 2 * 44100);
    expect(out.starts).toHaveLength(4);
    const total = 4 * 22050 + 2 * 44100;
    expect(out.starts![3]).toBeCloseTo((3 * 22050 + 2 * 44100) / total, 3);
  });

  it("inserts the body→tail gap from pauseMsPerGap before the refrain", async () => {
    const synthesize = await load();
    const withRefrain = [...lines, "The house is yours."];
    const out = await synthesize({
      key: "k", model: "heygen/heygen-voice-1-turbo", voice: "nadine",
      text: "", lines: withRefrain,
      pauseMsPerGap: [500, 1000, 1800],
      pauseMs: 0,
      tail: 1,
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    // speech: 4 × 44100 bytes (0.5 s each at 44100 Hz, raw mock output)
    // body gaps: silenceBytes(500, 44100) + silenceBytes(1000, 44100)
    // tail gap:  silenceBytes(1800, 44100)
    const rate = 44100;
    const speech = 4 * 44100;
    const bodyGap0 = Math.round(rate * 500 / 1000) * 2;   // 44100
    const bodyGap1 = Math.round(rate * 1000 / 1000) * 2;  // 88200
    const tailGap  = Math.round(rate * 1800 / 1000) * 2;  // 158760
    expect(out.audio.byteLength).toBe(44 + speech + bodyGap0 + bodyGap1 + tailGap);
    expect(out.starts).toHaveLength(4);
    const total = speech + bodyGap0 + bodyGap1 + tailGap;
    // The refrain starts after the 3 body chunks + 2 body gaps + tail gap.
    const refrainAt = 3 * 44100 + bodyGap0 + bodyGap1 + tailGap;
    expect(out.starts![3]).toBeCloseTo(refrainAt / total, 3);
  });
});

describe("atomic voices (#76)", () => {
  it("records the whole script in one request, with a pause written between lines", async () => {
    const synthesize = await load();
    const out = await synthesize({
      key: "k", model: "google/gemini-3.8-flash-lite-tts", voice: "Sulafat",
      text: lines.join("\n\n"), lines, pauseMs: 1500, instructions: "Speak slowly.", compact: true, atomic: true,
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(seen).toHaveLength(1);
    expect(seen[0].input).toBe(lines.join(" [pause] "));
    expect(seen[0].instructions).toBe("Speak slowly.");
    expect(out.starts).toHaveLength(3);
    expect(out.starts![0]).toBe(0);
    expect(out.starts![1]).toBeGreaterThan(0);
  });

  it("reports every request sent when the retries run out", async () => {
    failOn = lines.join(" [pause] ");
    const synthesize = await load();
    const out = await synthesize({
      key: "k", model: "google/gemini-3.8-flash-lite-tts", voice: "Sulafat",
      text: "", lines, pauseMs: 1500, atomic: true,
    });
    failOn = null;
    expect(out.ok).toBe(false);
    // The first request and both retries were sent, so all three are counted.
    expect(seen).toHaveLength(3);
    if (!out.ok) expect(out.sentChars).toBe(3 * lines.join(" [pause] ").length);
  });

  it("retries the whole request once the provider has a brief error", async () => {
    failOn = lines.join(" [pause] ");
    failTimes = 1;
    const synthesize = await load();
    const out = await synthesize({
      key: "k", model: "google/gemini-3.8-flash-lite-tts", voice: "Sulafat",
      text: "", lines, pauseMs: 1500, atomic: true,
    });
    failOn = null;
    failTimes = Infinity;
    expect(out.ok).toBe(true);
    expect(seen).toHaveLength(2);
    // Both requests are counted for the ledger, the failed one included.
    if (out.ok) expect(out.sentChars).toBe(2 * lines.join(" [pause] ").length);
  });

  it("records line by line when one piece is too long and its pauses cannot be found", async () => {
    bigOn = lines.join(" [pause] ");
    const synthesize = await load();
    const out = await synthesize({
      key: "k", model: "google/gemini-3.8-flash-lite-tts", voice: "Sulafat",
      text: "", lines, pauseMs: 1500, atomic: true, timeoutMs: 20_000,
    });
    bigOn = null;
    expect(out.ok).toBe(true);
    // One atomic request, then one per line.
    expect(seen.map((b) => b.input)).toEqual([lines.join(" [pause] "), ...lines]);
    // Both takes were billed: the thrown-away one is reported for the ledger.
    if (!out.ok) return;
    expect(out.requests).toBe(lines.length + 1);
    expect(out.sentChars).toBe(lines.join(" [pause] ").length + lines.join("").length);
  });

  it("records a refrain in its own request and joins it after the closing with no pause (#77)", async () => {
    voicedAtomic = true;
    const synthesize = await load();
    const withRefrain = [...lines, "The house is yours."];
    const out = await synthesize({
      key: "k", model: "google/gemini-3.8-flash-lite-tts", voice: "Sulafat",
      text: "", lines: withRefrain, pauseMs: 1500, compact: true, atomic: true, tail: 1,
    });
    voicedAtomic = false;
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    // One take for the script before the closing, then the closing and the refrain
    // each on their own: the two places the loop cuts are never taken from a single take.
    const body = lines.slice(0, -1).join(" [pause] ");
    expect(seen.map((b) => b.input).sort()).toEqual([body, "It is done.", "The house is yours."].sort());
    expect(out.requests).toBe(3);
    expect(out.tailDropped).toBeFalsy();
    const s = out.starts!;
    expect(s).toHaveLength(4);
    expect(s[3]).toBeGreaterThan(s[2]);
    expect(s[2]).toBeGreaterThan(s[1]);
    expect(out.sentChars).toBe(body.length + "It is done.".length + "The house is yours.".length);
  });

  it("gives the closing and the refrain exact starts even when the take's starts are estimated", async () => {
    const synthesize = await load();
    const withRefrain = [...lines, "The house is yours."];
    const out = await synthesize({
      key: "k", model: "google/gemini-3.8-flash-lite-tts", voice: "Sulafat",
      text: "", lines: withRefrain, pauseMs: 1500, atomic: true, tail: 1,
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    // The silent take has no pauses to find, so its own starts are estimates, but the
    // closing and the refrain start exactly where the pieces are joined.
    expect(seen).toHaveLength(3);
    const s = out.starts!;
    expect(s).toHaveLength(4);
    // 0.5 s take, 1.5 s pause, 0.5 s closing, 0.5 s refrain (44.1 kHz in the mock).
    const take = 44100, gap = 44100 * 1.5 * 2, total = take + gap + take + take;
    expect(s[2]).toBeCloseTo((take + gap) / total, 3);
    expect(s[3]).toBeCloseTo((take + gap + take) / total, 3);
  });

  it("keeps a long-paused script with its closing and refrain under the size limit", async () => {
    // 60 s pauses would fill the response with the body's own pause, leaving no
    // room for the closing; the body take leaves room for what is joined after it.
    voicedAtomic = true;
    const synthesize = await load();
    const out = await synthesize({
      key: "k", model: "google/gemini-3.8-flash-lite-tts", voice: "Sulafat",
      text: "", lines: [...lines, "The house is yours."], pauseMs: 60_000, atomic: true, tail: 1, timeoutMs: 20_000,
    });
    voicedAtomic = false;
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.tailDropped).toBeFalsy();
    expect(out.starts).toHaveLength(4);
    expect(out.audio.byteLength).toBeLessThanOrEqual(4_000_000);
  });

  it("leaves the same room when the body take falls back to line by line", async () => {
    // The body's single take is too long to keep, so it is recorded line by line,
    // and those pauses too leave room for the pause, closing and refrain after it.
    bigOn = lines.slice(0, -1).join(" [pause] ");
    voicedAtomic = true;
    const synthesize = await load();
    const out = await synthesize({
      key: "k", model: "google/gemini-3.8-flash-lite-tts", voice: "Sulafat",
      text: "", lines: [...lines, "The house is yours."], pauseMs: 300_000, atomic: true, tail: 1, timeoutMs: 20_000,
    });
    bigOn = null;
    voicedAtomic = false;
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.tailDropped).toBeFalsy();
    expect(out.starts).toHaveLength(4);
    expect(out.audio.byteLength).toBeLessThanOrEqual(4_000_000);
  });

  it("fails when the closing's own request fails, rather than play a script without it", async () => {
    failOn = "It is done.";
    const synthesize = await load();
    const out = await synthesize({
      key: "k", model: "google/gemini-3.8-flash-lite-tts", voice: "Sulafat",
      text: "", lines: [...lines, "The house is yours."], pauseMs: 1500, atomic: true, tail: 1, timeoutMs: 20_000,
    });
    failOn = null;
    expect(out.ok).toBe(false);
  });

  it.each(["It is done.", "The house is yours."])(
    "prefers a concurrent refusal of %s over an operational body failure",
    async (refusedInput) => {
      failOn = lines.slice(0, -1).join(" [pause] ");
      failStatus = 500;
      failMessage = "boom";
      refuseOn = refusedInput;
      requestBarrier = concurrentRequests([failOn, refuseOn]);
      try {
        const synthesize = await load();
        const out = await synthesize({
          key: "k", model: "google/gemini-3.8-flash-lite-tts", voice: "Sulafat",
          text: "", lines: [...lines, "The house is yours."], pauseMs: 1500,
          atomic: true, tail: 1, timeoutMs: 20_000,
        });
        expect(out).toMatchObject({ ok: false, status: 403, refused: true });
      } finally {
        requestBarrier = null;
        failOn = null;
        refuseOn = null;
        failTimes = Infinity;
      }
    },
  );

  it("keeps the script without the refrain when only the refrain's request fails", async () => {
    voicedAtomic = true;
    failOn = "The house is yours.";
    const synthesize = await load();
    const withRefrain = [...lines, "The house is yours."];
    const out = await synthesize({
      key: "k", model: "google/gemini-3.8-flash-lite-tts", voice: "Sulafat",
      text: "", lines: withRefrain, pauseMs: 1500, atomic: true, tail: 1, timeoutMs: 20_000,
    });
    voicedAtomic = false;
    failOn = null;
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.tailDropped).toBe(true);
    expect(out.starts).toHaveLength(3);
  });

  it("leaves voices without the flag line by line", async () => {
    const synthesize = await load();
    await synthesize({ key: "k", model: "google/gemini-3.8-flash-lite-tts", voice: "Sulafat", text: "", lines, pauseMs: 1500 });
    expect(seen).toHaveLength(3);
  });
});

describe("synthesize with format:pcm (Orpheus, #289)", () => {
  it("stitches Orpheus lines with real silence when format is pcm", async () => {
    const synthesize = await load();
    const out = await synthesize({
      key: "k", model: "canopylabs/orpheus-3b-0.1-ft", voice: "tara",
      text: lines.join("\n\n"), lines, pauseMs: 1000, speed: 0.85, format: "pcm", compact: true,
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    // 3 separate requests, each for one line
    expect(seen).toHaveLength(3);
    expect(seen.map((b) => b.input)).toEqual(lines);
    expect(seen.every((b) => b.response_format === "pcm")).toBe(true);
    // 3 x 0.5 s of speech (44100 bytes at 44.1 kHz), compacted to 22050 bytes, plus 2 pauses of 1 s (44100 bytes each)
    expect(out.audio.byteLength).toBe(44 + 3 * 22050 + 2 * 44100);
    expect(out.pauseMs).toBe(1000);
    expect(out.starts).toHaveLength(3);
  });

  it("does NOT stitch Orpheus without format:pcm (old behavior preserved)", async () => {
    const synthesize = await load();
    const out = await synthesize({
      key: "k", model: "canopylabs/orpheus-3b-0.1-ft", voice: "tara",
      text: lines.join("\n\n"), lines, pauseMs: 1000, speed: 0.85, compact: true,
    });
    expect(out.ok).toBe(true);
    // No stitching: single request with the full text
    expect(seen).toHaveLength(1);
  });

  it("Kokoro (format:pcm) is normalised like other PCM voices (#40)", async () => {
    const synthesize = await load();
    const out = await synthesize({
      key: "k", model: "hexgrad/kokoro-82m", voice: "af_heart",
      text: lines.join("\n\n"), lines, pauseMs: 1000, format: "pcm",
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    // With format:pcm, Kokoro goes through the PCM normalisation pipeline → WAV output.
    expect(out.mime).toBe("audio/wav");
    // Each line is recorded separately and stitched with silence.
    expect(seen).toHaveLength(3);
  });

  it("Fish (format:pcm) is normalised like other PCM voices (#40)", async () => {
    const synthesize = await load();
    const out = await synthesize({
      key: "k", model: "fish-audio/s2.1-pro-free:free", voice: "default",
      text: lines.join("\n\n"), lines, pauseMs: 1000, format: "pcm",
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.mime).toBe("audio/wav");
    expect(seen).toHaveLength(3);
  });

  it("4 MB cap still shrinks pauses first for format:pcm voice", async () => {
    // A pause long enough that adding it would push the file over 4 MB, even though speech is small.
    // At 44.1 kHz (what the mock server returns), 300 s × 2 gaps = 600 s of silence
    // = 600 × 44100 × 2 = 52,920,000 bytes >> 4 MB.
    const synthesize = await load();
    const out = await synthesize({
      key: "k", model: "canopylabs/orpheus-3b-0.1-ft", voice: "tara",
      text: lines.join("\n\n"), lines, pauseMs: 300_000, format: "pcm",
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    // pauses were shrunk to fit under the 4 MB cap
    expect(out.pauseMs).toBeLessThan(300_000);
  });

  it("surfaces refused=true when a concurrent line is refused while an earlier line fails operationally", async () => {
    // Input order puts the operational failure first, but both requests must
    // already be in flight before either response can stop new work.
    failOn = lines[0];
    failStatus = 500;
    failMessage = "boom";
    refuseOn = lines[1];
    requestBarrier = concurrentRequests([failOn, refuseOn]);
    try {
      const synthesize = await load();
      const out = await synthesize({
        key: "k", model: "canopylabs/orpheus-3b-0.1-ft", voice: "tara",
        text: lines.join("\n\n"), lines, pauseMs: 1000, format: "pcm",
      });
      expect(out).toMatchObject({ ok: false, status: 403, refused: true });
    } finally {
      requestBarrier = null;
      failOn = null;
      refuseOn = null;
      failTimes = Infinity;
    }
  });

  it("keeps a provider HTTP 429 operational even when its message mentions moderation", async () => {
    failOn = lines[0];
    failStatus = 429;
    failMessage = "Your input was flagged by moderation.";
    try {
      const synthesize = await load();
      const out = await synthesize({
        key: "k", model: "canopylabs/orpheus-3b-0.1-ft", voice: "tara",
        text: lines[0], format: "pcm",
      });
      expect(out).toMatchObject({ ok: false, status: 502, refused: false });
    } finally {
      failOn = null;
      failStatus = 500;
      failMessage = "boom";
    }
  });
});

describe("provider refusals and broken response bodies", () => {
  const model = "google/gemini-3.8-flash-lite-tts";
  const voice = "Sulafat";
  const privateText = "private text echoed by the upstream voice service";
  const refrain = "The house is yours.";

  it.each([
    [422, { flagged_input: privateText, reasons: [privateText] }, "Invalid request."],
    [413, { error_type: "refusal" }, "Invalid request."],
    [503, { error_type: "content_policy_violation", raw: privateText }, "Service unavailable."],
    [200, { error_type: "refusal" }, privateText],
    [403, {}, `Your input was flagged by moderation: ${privateText}`],
  ] as const)("does not retry or reveal details for a refusal on HTTP %i", async (status, metadata, message) => {
    const synthesize = await load();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({ error: { message, metadata } }, { status }),
    );
    try {
      const atomic = status === 413;
      const out = await synthesize({
        key: "k", model, voice, text: lines[0], speed: 0.85,
        ...(atomic ? { lines, atomic, pauseMs: 500 } : {}),
      });
      expect(out).toMatchObject({
        ok: false, status: status === 200 ? 422 : status, refused: true,
        sentChars: (atomic ? lines.join(" [pause] ") : lines[0]).length,
      });
      expect(JSON.stringify(out)).not.toContain(privateText);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      fetchMock.mockRestore();
    }
  });

  it.each([false, true])("keeps a concurrent refusal when another response body fails (atomic=%s)", async (atomic) => {
    const synthesize = await load();
    const body = atomic ? lines.slice(0, -1).join(" [pause] ") : lines[0];
    const refused = atomic ? refrain : lines[1];
    const { promise: bodyFailed, resolve: release } = Promise.withResolvers<void>();
    const broken = new Response(null, { headers: { "Content-Type": "audio/pcm" } });
    vi.spyOn(broken, "arrayBuffer").mockImplementationOnce(() => {
      release();
      if (atomic) return Promise.reject(new TypeError(privateText));
      throw new TypeError(privateText);
    });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const { input } = JSON.parse(String(init?.body));
      if (input === body) return broken;
      if (input === refused) {
        await bodyFailed;
        return Response.json({ error: { message: privateText, metadata: { flagged_input: privateText } } }, { status: 403 });
      }
      return new Response(new ArrayBuffer(4800), { headers: { "Content-Type": "audio/pcm;rate=24000" } });
    });
    try {
      const out = await synthesize({
        key: "k", model, voice, text: "", pauseMs: 500, atomic,
        lines: atomic ? [...lines, refrain] : lines, tail: atomic ? 1 : 0,
      });
      const sentChars = body.length + refused.length + lines[2].length;
      expect(out).toMatchObject({ ok: false, status: 403, refused: true, sentChars });
      expect(JSON.stringify(out)).not.toContain(privateText);
      expect(fetchMock).toHaveBeenCalledTimes(3);
    } finally {
      fetchMock.mockRestore();
    }
  });

  it.each(["", "   ", refrain])("drops an absent or empty recorded refrain (%j) without claiming a start for it", async (tail) => {
    const synthesize = await load();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const { input } = JSON.parse(String(init?.body));
      return new Response(new ArrayBuffer(input === tail ? 0 : 4800), { headers: { "Content-Type": "audio/pcm;rate=24000" } });
    });
    try {
      const out = await synthesize({ key: "k", model, voice, text: "", lines: [...lines, tail], tail: 1, pauseMs: 500, atomic: true });
      expect(out).toMatchObject({ ok: true, tailDropped: true });
      if (out.ok) expect(out.starts).toHaveLength(lines.length);
      expect(fetchMock).toHaveBeenCalledTimes(tail.trim() ? 3 : 2);
    } finally {
      fetchMock.mockRestore();
    }
  });
});

describe("isContentRefusal", () => {
  it.each<[number, string, boolean]>([
    [403, "Your input was flagged by moderation.", true],
    [400, "The text violates our usage policy.", true],
    [422, "Rejected by the safety system.", true],
    [451, "Unavailable.", true],
    [403, "Key limit exceeded.", false],
    [403, "OpenRouter returned 403.", false],
    [400, "Unknown voice.", false],
    [401, "Invalid API key.", false],
    [404, "No such model.", false],
    [408, "Request timeout.", false],
    [429, "Rate limit exceeded.", false],
    [429, "Your input was flagged by moderation.", false],
    [500, "Internal error.", false],
    [503, "Overloaded.", false],
  ])("%i %s -> %s", async (status, message, refused) => {
    const { isContentRefusal } = await import("@/lib/server/tts");
    expect(isContentRefusal(status, message)).toBe(refused);
  });
});

it("splits oversized stitched lines within provider limits while preserving logical line timing", async () => {
  const synthesize = await load();
  const lines = ["A calm sentence. ".repeat(28).trim(), "A short second line."];
  const out = await synthesize({ key: "k", model: "canopylabs/orpheus-3b-0.1-ft", voice: "tara", text: lines.join("\n\n"), lines, format: "pcm", pauseMs: 500 });
  expect(out.ok).toBe(true);
  expect(seen.length).toBeGreaterThan(2);
  expect(seen.every(r => String(r.input).length <= 300)).toBe(true);
  if (out.ok) {
    expect(out.starts).toHaveLength(2);
    expect(out.lineEnds).toHaveLength(2);
    expect(out.starts![0]).toBe(0);
    expect(out.starts![1]).toBeGreaterThan(out.lineEnds![0]);
    expect(out.requests).toBe(seen.length);
  }
});
