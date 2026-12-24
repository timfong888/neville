// AT-251: writeScript must try all configured models when the first returns an unusable reply.
//
// Root cause (issue #251): writeScript has a 2-iteration cap (for i < 2). When model 0
// returns an unusable reply, the retry on model 0 uses both iterations; model 1 is never tried.
// The user gets a generic template script instead of a real recording.
//
// AT-540: writeVisualizationScript must try the next model when the first returns too-short output.
//
// Root cause (issue #540): scaledMaxChars formula produced a ceiling too small for the word
// budget, so cleanLines always returned null. Fixed formula is wordBudget * 8. This test
// verifies the chain fallback: first model too-short → second model succeeds.
//
// Tests FAIL on main for #251 (writeScript 2-iteration cap). #540 regression test passes on main.

import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// Two script models: model-a always returns unusable text, model-b returns a valid script.
const MODEL_A = "at251/model-a";
const MODEL_B = "at251/model-b";

// Two viz models for the #540 test.
const VIZ_MODEL_A = "at540/viz-a";
const VIZ_MODEL_B = "at540/viz-b";

// A reply too short to pass cleanLines (< 8 lines, < 70 words).
const UNUSABLE_REPLY = "Short reply.";

// A valid script that passes cleanLines with scriptMinLines=8 and scriptMinWords=70.
const VALID_LINES = [
  "You breathe in the calm morning air and feel steady.",
  "Your shoulders drop and your chest opens with ease.",
  "Every breath brings new energy into your day ahead.",
  "You move through the world with quiet natural confidence.",
  "People notice the calm way you carry yourself forward.",
  "Your voice is clear and your words land with presence.",
  "The strength inside you is real and always present here.",
  "You walk forward with peace in every single step taken.",
  "Each moment holds space for you to grow and flourish.",
  "You are grounded and whole in everything you choose now.",
];
const VALID_REPLY = `${VALID_LINES.join("\n")}\n\nTitle: I am calm\n\nRefrain: You are grounded.`;

// A valid 3-minute visualization script (~360 words, within 306-414 range) for #540 regression.
// 40 lines × 9 words each = 360 words. cleanLines adds closing (3 words) = 363 total.
const VIZ_LINES: string[] = [
  "You settle into a calm and easy place.",
  "Your breath moves gently in and out now.",
  "The air around you feels warm and soft.",
  "Your shoulders drop and your chest opens wide.",
  "A quiet stillness fills the room you rest.",
  "You feel the weight leave your tired arms.",
  "Each breath brings a deeper sense of calm.",
  "The light around you glows warm and gold.",
  "You are safe and held in this place.",
  "Your mind grows still like water at rest.",
  "The ground beneath you feels solid and sure.",
  "You notice the quiet hum of gentle peace.",
  "Your hands rest open and relaxed at sides.",
  "A wave of calm rolls through your chest.",
  "You breathe in strength and breathe out tension.",
  "The world outside fades to a soft hush.",
  "You feel your heart beat steady and slow.",
  "Each moment here is yours to keep always.",
  "The warmth spreads down through your legs now.",
  "You are grounded and present in this space.",
  "Your body feels light and free of weight.",
  "A gentle breeze moves across your calm face.",
  "You hear the sound of your own breath.",
  "The peace you feel is real and lasting.",
  "Your thoughts drift by like clouds in sky.",
  "You let them pass without holding on tight.",
  "The calm deepens with every single slow breath.",
  "You are whole and complete in this moment.",
  "Your spirit rests in a place of safety.",
  "The light around you grows brighter and warmer.",
  "You feel a smile forming on your lips.",
  "Each breath draws you deeper into the calm.",
  "Your body sinks into a state of rest.",
  "The peace you carry is always inside you.",
  "You are strong and calm and fully present.",
  "Your breath is the anchor that holds you.",
  "The world will wait while you rest here.",
  "You feel gratitude rising in your open chest.",
  "Every cell in your body hums with peace.",
  "You are ready to carry this calm forward.",
];
const VIZ_VALID_REPLY = `${VIZ_LINES.join("\n")}\n\nRefrain: You are at peace.`;

// A too-short viz reply (~50 words, well below 306-word minimum for 3 min).
const VIZ_SHORT_REPLY = "You breathe. You feel calm. Peace settles. Rest comes.";

vi.mock("@/config/limits.json", () => ({
  default: {
    generationEnabled: true,
    spendCeilingUsd: 10,
    perIpPerDay: 6,
    globalPerDay: 150,
    maxWantChars: 280,
    maxScriptChars: 800,
    scriptMinLines: 8,
    scriptMinWords: 70,
    scriptModels: [MODEL_A, MODEL_B],
    scriptReasoningEffort: "low",
    scriptMaxTokens: 3000,
    scriptTimeoutMs: 30000,
    scriptTryTimeoutMs: 15000,
    vetModels: ["test-vet"],
    adultScriptModels: [],
    adultTtsFallback: [],
    standardTtsFallback: [],
    nameEveryWords: 50,
    nameMin: 0.35,
    nameMax: 0.5,
    minGapWords: 10,
  },
}));

vi.mock("@/lib/adult/outputGate", () => ({
  classifyScript: () => ({ verdict: "pass" }),
}));

let server: Server;
let modelRequested: string[] = [];
let modelBReply = VALID_REPLY;

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url?.startsWith("/models")) {
      return res.end(JSON.stringify({ data: [{ id: MODEL_A }, { id: MODEL_B }, { id: VIZ_MODEL_A }, { id: VIZ_MODEL_B }] }));
    }
    if (req.url?.startsWith("/chat/completions")) {
      let body = "";
      req.on("data", (d: Buffer) => { body += d.toString(); });
      req.on("end", () => {
        const parsed = JSON.parse(body) as { model?: string };
        const model = parsed.model ?? "";
        modelRequested.push(model);
        res.setHeader("Content-Type", "application/json");

        if (model === MODEL_A) {
          res.end(JSON.stringify({ choices: [{ message: { content: UNUSABLE_REPLY } }], usage: { cost: 0.001 } }));
        } else if (model === MODEL_B) {
          res.end(JSON.stringify({ choices: [{ message: { content: modelBReply } }], usage: { cost: 0.002 } }));
        } else if (model === VIZ_MODEL_A) {
          res.end(JSON.stringify({ choices: [{ message: { content: VIZ_SHORT_REPLY } }], usage: { cost: 0.001 } }));
        } else if (model === VIZ_MODEL_B) {
          res.end(JSON.stringify({ choices: [{ message: { content: VIZ_VALID_REPLY } }], usage: { cost: 0.002 } }));
        } else {
          res.end(JSON.stringify({ choices: [{ message: { content: UNUSABLE_REPLY } }], usage: { cost: 0 } }));
        }
      });
      return;
    }
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address() as { port: number };
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${addr.port}`;
  process.env.OPENROUTER_API_KEY = "test-key";
});

afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
  delete process.env.OPENROUTER_API_KEY;
});

describe("#251: writeScript tries all models when first is unusable (FAILS on main)", () => {
  it("varies names in a five-line script when the name model is unavailable", async () => {
    const body = [
      "Tim, you breathe softly in the warm light.",
      "Tim, your shoulders settle into steady calm.",
      "Tim, you feel the warmth around you.",
      "Tim, your breath flows gently and freely.",
    ];
    modelBReply = body.join("\n");
    modelRequested = [];
    // Reload the writer with test-specific limits, then restore the suite's mock.
    const suiteLimits = (await import("@/config/limits.json")).default;
    vi.doMock("@/config/limits.json", async () => {
      const actual = await vi.importActual<{ default: Record<string, unknown> }>("@/config/limits.json");
      return { default: { ...actual.default, scriptModels: [MODEL_B], vetModels: [], scriptMinLines: 4, scriptMinWords: 20 } };
    });
    try {
      vi.resetModules();
      const { writeScript } = await import("@/lib/server/writer");
      const result = await writeScript({ key: "test", want: "calm", name: "Tim", variant: 0 });
      expect(result.source).toBe("model");
      expect(result.lines).toHaveLength(5);
      const named = result.lines.filter((line) => /\bTim\b/i.test(line));
      expect(named).toHaveLength(2);
      expect(named.some((line) => /^Tim,/i.test(line))).toBe(true);
      expect(named.some((line) => /,\s*Tim[.!?]$/i.test(line))).toBe(true);
      for (let i = 1; i < result.lines.length; i++) {
        expect(/\bTim\b/i.test(result.lines[i]) && /\bTim\b/i.test(result.lines[i - 1])).toBe(false);
      }
      expect(modelRequested).not.toContain("test-vet");
    } finally {
      modelBReply = VALID_REPLY;
      vi.doMock("@/config/limits.json", () => ({ default: suiteLimits }));
      vi.resetModules();
    }
  });

  it("model-a unusable, model-b tried, returns source:'model' from model-b", async () => {
    modelRequested = [];
    vi.resetModules();
    const { writeScript } = await import("@/lib/server/writer");
    const result = await writeScript({
      key: "test",
      want: "I am calm and confident",
      name: "Tim",
      variant: 0,
      attemptId: "at251-chain",
    });
    expect(result.source).toBe("model");
    expect(result.model).toBe(MODEL_B);
    expect(modelRequested).toContain(MODEL_B);
  });

  it("model-a unusable, model-b appears in request log", async () => {
    modelRequested = [];
    vi.resetModules();
    const { writeScript } = await import("@/lib/server/writer");
    await writeScript({
      key: "test",
      want: "I am calm and confident",
      name: "Tim",
      variant: 0,
      attemptId: "at251-log",
    });
    expect(modelRequested.filter((m) => m === MODEL_B).length).toBeGreaterThan(0);
  });

  it("all models unusable returns source:'template' (generic as last resort)", async () => {
    modelRequested = [];
    vi.resetModules();
    vi.doMock("@/config/limits.json", () => ({
      default: {
        generationEnabled: true,
        spendCeilingUsd: 10,
        perIpPerDay: 6,
        globalPerDay: 150,
        maxWantChars: 280,
        maxScriptChars: 800,
        scriptMinLines: 8,
        scriptMinWords: 70,
        scriptModels: [MODEL_A],
        scriptReasoningEffort: "low",
        scriptMaxTokens: 3000,
        scriptTimeoutMs: 30000,
        scriptTryTimeoutMs: 15000,
        vetModels: ["test-vet"],
        adultScriptModels: [],
        adultTtsFallback: [],
        standardTtsFallback: [],
        nameEveryWords: 50,
        nameMin: 0.35,
        nameMax: 0.5,
        minGapWords: 10,
      },
    }));
    const { writeScript } = await import("@/lib/server/writer");
    const result = await writeScript({
      key: "test",
      want: "I am calm and confident",
      name: "Tim",
      variant: 0,
      attemptId: "at251-all-fail",
    });
    expect(result.source).toBe("template");
  });
});

describe("#540: writeVisualizationScript tries next model when first is too short (regression)", () => {
  it("viz model-a too short, viz model-b tried, returns ok:true", async () => {
    modelRequested = [];
    vi.resetModules();
    vi.doMock("@/config/limits.json", () => ({
      default: {
        generationEnabled: true,
        spendCeilingUsd: 10,
        perIpPerDay: 6,
        globalPerDay: 150,
        maxWantChars: 280,
        maxScriptChars: 800,
        scriptMinLines: 8,
        scriptMinWords: 70,
        scriptModels: [VIZ_MODEL_A, VIZ_MODEL_B],
        scriptReasoningEffort: "low",
        scriptMaxTokens: 3000,
        scriptTimeoutMs: 30000,
        scriptTryTimeoutMs: 15000,
        vetModels: ["test-vet"],
        adultScriptModels: [],
        adultTtsFallback: [],
        standardTtsFallback: [],
        nameEveryWords: 50,
        nameMin: 0.35,
        nameMax: 0.5,
        minGapWords: 10,
      },
    }));
    const { writeVisualizationScript } = await import("@/lib/server/writer");
    const result = await writeVisualizationScript({
      key: "test",
      want: "I am calm and at peace",
      focus: "I am a natural early riser",
      name: "Tim",
      durationMinutes: 3,
      variant: 0,
      attemptId: "at540-chain",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.script.model).toBe(VIZ_MODEL_B);
    }
    expect(modelRequested).toContain(VIZ_MODEL_B);
  });
});
