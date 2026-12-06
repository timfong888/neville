// Records one sample per Orpheus voice to public/voice-samples/pick/,
// then hashes each file and reports whether the provider distinguishes voices.
//
//   OPENROUTER_API_KEY=... node scripts/record-orpheus-voices.mjs [--dry]
//
// Orpheus returns raw PCM. We wrap it in a WAV header, then encode to MP3
// with ffmpeg. Needs ffmpeg.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

// Resolve ffmpeg to an absolute path so the command does not depend on PATH
// (avoids SonarCloud S4036: "PATH variable only contains fixed directories").
const ffmpegWhich = spawnSync("/usr/bin/which", ["ffmpeg"], { encoding: "utf8" });
if (ffmpegWhich.status !== 0) throw new Error("ffmpeg not found; install it before running this script.");
const FFMPEG = ffmpegWhich.stdout.trim();

const API = process.env.OPENROUTER_BASE_URL ?? "https://openrouter.ai/api/v1";
const KEY = process.env.OPENROUTER_API_KEY;
const MODEL = "canopylabs/orpheus-3b-0.1-ft";
const OUT = "public/voice-samples/pick";
const ORPHEUS_RATE = 24000; // Orpheus returns 24 kHz PCM

const VOICES = ["tara", "leah", "jess", "leo", "dan", "mia", "zac", "zoe"];
const TEXT = "Every step you take today moves you forward.";

function wavHeader(pcmBytes, rate) {
  const buf = Buffer.alloc(44 + pcmBytes);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + pcmBytes, 4);
  buf.write("WAVE", 8); buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(pcmBytes, 40);
  return buf;
}

function toMp3(pcmBuf, rate, outFile) {
  const wavBuf = wavHeader(pcmBuf.length, rate);
  pcmBuf.copy(wavBuf, 44);
  const r = spawnSync(FFMPEG, [
    "-y", "-loglevel", "error",
    "-f", "wav", "-i", "pipe:0",
    "-codec:a", "libmp3lame", "-b:a", "64k",
    outFile,
  ], { input: wavBuf, maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
}

if (process.argv.includes("--dry")) {
  console.log(JSON.stringify({ MODEL, VOICES, TEXT, OUT }, null, 2));
  process.exit(0);
}

if (!KEY) throw new Error("Set OPENROUTER_API_KEY.");
mkdirSync(OUT, { recursive: true });

const results = [];
for (const voice of VOICES) {
  const outFile = `${OUT}/orpheus-${voice}.mp3`;
  console.log(`Recording ${voice}...`);
  const res = await fetch(`${API}/audio/speech`, {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json", "X-Title": "Neville" },
    body: JSON.stringify({ model: MODEL, voice, input: TEXT, response_format: "pcm" }),
  });
  if (!res.ok) {
    const body = await res.text();
    console.error(`  FAILED ${res.status}: ${body.slice(0, 200)}`);
    results.push({ voice, file: outFile, status: res.status, error: body.slice(0, 200), hash: null });
    if (res.status === 401) {
      console.error("401 Unauthorized — stopping (do not retry in a loop).");
      break;
    }
    continue;
  }
  const pcm = Buffer.from(await res.arrayBuffer());
  toMp3(pcm, ORPHEUS_RATE, outFile);
  const hash = createHash("sha256").update(readFileSync(outFile)).digest("hex").slice(0, 16);
  console.log(`  OK  ${outFile}  sha256prefix=${hash}`);
  results.push({ voice, file: outFile, status: 200, hash });
}

console.log("\n=== HASH TABLE ===");
const hashes = results.filter((r) => r.hash).map((r) => `${r.voice.padEnd(8)} ${r.hash}`);
hashes.forEach((h) => console.log(h));

const uniqueHashes = new Set(results.filter((r) => r.hash).map((r) => r.hash));
if (uniqueHashes.size === 1 && results.filter((r) => r.hash).length > 1) {
  console.log("\nCONCLUSION: All hashes match — provider IGNORES the voice parameter.");
} else if (uniqueHashes.size > 1) {
  console.log(`\nCONCLUSION: ${uniqueHashes.size} distinct hashes — provider HONOURS the voice parameter.`);
} else {
  console.log("\nCONCLUSION: Insufficient data (fewer than 2 successful recordings).");
}

writeFileSync(`${OUT}/orpheus-hash-report.json`, JSON.stringify({ text: TEXT, model: MODEL, results, uniqueHashCount: uniqueHashes.size }, null, 2));
console.log(`\nReport written to ${OUT}/orpheus-hash-report.json`);
