// #928 (NEV-60), PR A: the chosen tone changes what a recording sounds like on
// the adult voice and on re-records, not only on Gemini voices.
//   AT-928-1  adult Create: the script writer is told the tone.
//   AT-928-2  adult Create and adult re-record: tone scales the chosen pause.
//   AT-928-3  re-record: tone scales the chosen pause on voices that take no
//             style instruction; voices that take one keep the chosen pause.
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveTone, type ToneId } from "@/lib/delivery";
import type * as Limits from "@/lib/server/limits";
import { createCreditsMock, createPaywallMock } from "./name-frequency-fixture";

vi.mock("server-only", () => ({}));

const { pauses } = vi.hoisted(() => ({ pauses: [] as (number | undefined)[] }));
vi.mock("@/lib/server/tts", () => ({
  synthesize: async (args: { pauseMs?: number }) => {
    pauses.push(args.pauseMs);
    return { ok: true, audio: new ArrayBuffer(8), mime: "audio/wav", requests: 1, ids: [], speedApplied: false, sentChars: 8 };
  },
}));
vi.mock("@/lib/server/ledger", () => ({ record: async () => undefined, estimateSpeech: async () => 0 }));
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));
vi.mock("@/lib/server/accounts", () => ({
  currentUser: async () => ({ id: "u-adult", email: "adult@test.com", emailVerified: true }),
}));
vi.mock("@/lib/server/paywall", () => createPaywallMock("adult@test.com"));
vi.mock("@/lib/credits", () => createCreditsMock());
vi.mock("@/lib/server/limits", async (importActual) => ({
  ...(await importActual<typeof Limits>()),
  takeSlot: async () => null,
  underCeiling: async () => ({ ok: true, usage: 0 }),
}));

/** The user message of every script request. */
const wishes: { feel?: string }[] = [];
let server: Server;
let manifest: (req: Request) => Promise<Response>;
let rerecord: (req: Request) => Promise<Response>;

beforeAll(async () => {
  const limits = (await import("@/config/limits.json")).default;
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.url?.startsWith("/models")) {
        return res.end(JSON.stringify({ data: limits.adultScriptModels.map((id) => ({ id })) }));
      }
      if (req.url?.startsWith("/chat/completions")) {
        const { messages } = JSON.parse(raw) as { messages: { content: string }[] };
        wishes.push(JSON.parse(messages[1].content) as { feel?: string });
      }
      // No script comes back: only the request matters here.
      res.statusCode = 404;
      res.end("{}");
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address() as { port: number };
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${addr.port}`;
  process.env.OPENROUTER_API_KEY = "test-key";
  process.env.ADULT_TIER_ENABLED = "true";
  process.env.ADULT_TIER_EMAILS = "adult@test.com";
  // Imported late: the OpenRouter base URL is read when these modules load.
  ({ POST: manifest } = await import("@/app/api/manifest/route"));
  ({ POST: rerecord } = await import("@/app/api/rerecord/route"));
});

afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.ADULT_TIER_ENABLED;
  delete process.env.ADULT_TIER_EMAILS;
});

beforeEach(() => {
  pauses.length = 0;
  wishes.length = 0;
});

const post = (path: string, body: object) =>
  new Request(`http://localhost/api/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Neville-Voice-Contract": "fixed-v1", "x-real-ip": "10.9.2.8" },
    body: JSON.stringify(body),
  });

const create = (body: object) => manifest(post("manifest", { want: "I am calm.", name: "", ...body }));
const edit = (voiceId: string, body: object) =>
  rerecord(post("rerecord", {
    lines: ["You are calm.", "You are here."], originalLines: ["You are calm."],
    voiceId, originalVoiceId: voiceId, ...body,
  }));

/** Long pauses (2600 ms) scaled by 0.8, 1, 1.2 and 1.5. */
const LONG: [ToneId, number][] = [["energetic", 2080], ["calm", 2600], ["soft", 3120], ["sleep", 3900]];

describe("AT-928-1: the adult writer is told the tone", () => {
  it.each(LONG)("%s", async (tone) => {
    await create({ tone });
    expect(wishes[0]?.feel).toBe(resolveTone(tone).scriptNote);
  });
});

describe("AT-928-2: the adult voice's pause follows the tone", () => {
  it.each(LONG)("Create, %s with Long pauses", async (tone, ms) => {
    expect((await create({ tone, cadenceStep: "long", scriptMode: "exact" })).status).toBe(200);
    expect(pauses).toEqual([ms]);
  });

  it.each(LONG)("re-record, %s with Long pauses", async (tone, ms) => {
    expect((await edit("orpheus-tara", { tone, cadenceStep: "long" })).status).toBe(200);
    expect(pauses).toEqual([ms]);
  });
});

describe("AT-928-3: re-record on a standard voice", () => {
  it.each(LONG)("a voice with no style instruction: %s scales Long pauses", async (tone, ms) => {
    expect((await edit("heygen-nadine", { tone, cadenceStep: "long" })).status).toBe(200);
    expect(pauses).toEqual([ms]);
  });

  it("a voice that takes a style instruction keeps the chosen pause", async () => {
    expect((await edit("gemini-kore", { tone: "sleep", cadenceStep: "long" })).status).toBe(200);
    expect(pauses).toEqual([2600]);
  });
});
