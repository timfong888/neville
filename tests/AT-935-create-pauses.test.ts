// #935 (NEV-64): the Pauses choice on Create reaches standard voices recorded
// line by line. The voice service is a local server that returns tone with no
// silence in it, so every silent run in the recording is a gap the app put there.
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { toManifestation, type Made } from "@/lib/create";
import type * as Limits from "@/lib/server/limits";
import { createCreditsMock, createPaywallMock } from "./name-frequency-fixture";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/ledger", () => ({ record: async () => undefined, estimateSpeech: async () => 0 }));
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));
vi.mock("@/lib/server/accounts", () => ({
  currentUser: async () => ({ id: "u-std", email: "std@test.com", emailVerified: true }),
}));
vi.mock("@/lib/server/paywall", () => createPaywallMock("std@test.com"));
vi.mock("@/lib/credits", () => createCreditsMock());
vi.mock("@/lib/server/limits", async (importActual) => ({
  ...(await importActual<typeof Limits>()),
  takeSlot: async () => null,
  underCeiling: async () => ({ ok: true, usage: 0 }),
}));

const RATE = 24_000;
const tone = (seconds: number) => Buffer.from(new Int16Array(RATE * seconds).fill(8000).buffer);

/** The text of every speech request. */
const inputs: string[] = [];
let server: Server;
let manifest: (req: Request) => Promise<Response>;

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const { input } = JSON.parse(raw) as { input: string };
      inputs.push(input);
      res.setHeader("Content-Type", `audio/pcm;rate=${RATE}`);
      // A one-piece take of several lines is too long to send and has no pause to cut at.
      res.end(tone(input.includes("[pause]") ? 90 : 1));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address() as { port: number };
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${addr.port}`;
  process.env.OPENROUTER_API_KEY = "test-key";
  // Imported late: the OpenRouter base URL is read when these modules load.
  ({ POST: manifest } = await import("@/app/api/manifest/route"));
});

afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
  delete process.env.OPENROUTER_API_KEY;
});

beforeEach(() => {
  inputs.length = 0;
});

// Three script lines. Repeating adds the longest sentence as the refrain, which
// is recorded as two phrases.
const WANT = "I am calm. I am as calm as a sea and as I go on.";

/** Records `WANT` and returns the length of each silent run, in ms. */
async function gaps(body: object): Promise<number[]> {
  const res = await manifest(new Request("http://localhost/api/manifest", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-real-ip": "10.9.3.5" },
    body: JSON.stringify({ want: WANT, name: "", voiceId: "heygen-nadine", scriptMode: "exact", ...body }),
  }));
  expect(res.status).toBe(200);
  const wav = Buffer.from(await res.arrayBuffer());
  const rate = wav.readUInt32LE(24);
  const out: number[] = [];
  let run = 0;
  for (let at = 44; at < wav.length; at += 2) {
    if (wav.readInt16LE(at) === 0) run++;
    else if (run) {
      out.push(Math.round((run * 1000) / rate));
      run = 0;
    }
  }
  return out;
}

const CHOICES: [string, number][] = [["short", 900], ["natural", 1500], ["long", 2600]];

describe("AT-935-1..3: the choice is the gap between lines", () => {
  it.each(CHOICES)("%s: %i ms", async (cadenceStep, ms) => {
    expect(await gaps({ cadenceStep })).toEqual([ms, ms]);
  });
});

describe("AT-935-4: the closing refrain", () => {
  it.each(CHOICES)("%s: %i ms before it", async (cadenceStep, ms) => {
    expect((await gaps({ cadenceStep, repeat: true }))[2]).toBe(ms);
  });
});

describe("AT-935-5: a break inside a line", () => {
  it.each(CHOICES)("%s: stays 500 ms", async (cadenceStep) => {
    expect((await gaps({ cadenceStep, repeat: true }))[3]).toBe(500);
  });
});

describe("AT-935-6: a one-piece voice that falls back to line by line", () => {
  it.each(CHOICES)("%s: %i ms between lines", async (cadenceStep, ms) => {
    expect(await gaps({ cadenceStep, voiceId: "gemini-kore" })).toEqual([ms, ms]);
  });
});

describe("AT-935-7: no choice", () => {
  it("keeps the built-in gaps", async () => {
    expect(await gaps({ repeat: true })).toEqual([1200, 1200, 1800, 500]);
  });
});

describe("AT-935-8: provider requests", () => {
  it.each(["heygen-nadine", "gemini-kore"])("%s: the same for every choice", async (voiceId) => {
    const sent: string[][] = [];
    for (const cadenceStep of [undefined, "short", "natural", "long"]) {
      inputs.length = 0;
      await gaps({ cadenceStep, voiceId, repeat: true });
      sent.push([...inputs].sort());
    }
    expect(sent).toEqual(Array(4).fill(sent[0]));
  });
});

describe("AT-935-9: the saved recording", () => {
  it.each(CHOICES)("keeps %s", (cadenceStep) => {
    const made: Made = { lines: ["You are calm."], title: "Calm", note: "", recording: null };
    expect(toManifestation(made, { want: WANT, name: "", cadenceStep }, "id").cadenceStep).toBe(cadenceStep);
  });
});
