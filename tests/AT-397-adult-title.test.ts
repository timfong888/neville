// AT-3 (issue 397): adult title selection and fallback.
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const ADULT_MODEL = "adult-title-at3/model";
const TITLE_MODEL_CALLED: string[] = [];

vi.mock("@/config/limits.json", () => ({
  default: {
    generationEnabled: true,
    spendCeilingUsd: 10,
    perIpPerDay: 6,
    globalPerDay: 150,
    maxWantChars: 280,
    maxScriptChars: 800,
    scriptMinLines: 2,
    scriptMinWords: 10,
    scriptModels: ["test-std"],
    scriptReasoningEffort: "low",
    scriptMaxTokens: 3000,
    scriptTimeoutMs: 10000,
    scriptTryTimeoutMs: 8000,
    vetModels: ["test-vet"],
    adultScriptModels: [ADULT_MODEL],
    adultTtsFallback: [],
    titleModel: "normal/title-model",
    adultTitleModel: "adult/title-model",
    nameEveryWords: 50,
    nameMin: 5,
    nameMax: 8,
    minGapWords: 10,
  },
}));

vi.mock("@/lib/adult/outputGate", () => ({
  classifyScript: () => ({ verdict: "allow" }),
}));

const GOOD_SCRIPT_LINES = [
  "Title: I am calm",
  "Take a slow breath in and let it settle.",
  "You are whole and complete.",
  "You are calm and confident.",
  "You are strong and capable.",
  "You are loved and worthy.",
  "You are here and present.",
  "You are open and willing.",
  "You are clear and at ease.",
  "You are more than enough.",
  "You are free and at peace.",
  "You are exactly where you need to be.",
  "It is done.",
];

let server: Server;
let includeScriptTitle = true;

beforeEach(() => {
  includeScriptTitle = true;
  TITLE_MODEL_CALLED.length = 0;
});

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (d: Buffer) => { body += d.toString(); });
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.url?.startsWith("/models")) {
        return res.end(JSON.stringify({ data: [{ id: ADULT_MODEL }] }));
      }
      if (req.url?.startsWith("/chat/completions")) {
        const parsed = JSON.parse(body) as { model?: string };
        if (parsed.model !== ADULT_MODEL) {
          // This is a title call: record the model and return a valid I AM title.
          TITLE_MODEL_CALLED.push(parsed.model ?? "");
          return res.end(JSON.stringify({
            choices: [{ message: { content: "I AM CALM AND AT PEACE" } }],
            usage: { cost: 0.0001 },
          }));
        }
        // Script call: return a valid script.
        return res.end(JSON.stringify({
          choices: [{ message: { content: `${(includeScriptTitle ? GOOD_SCRIPT_LINES : GOOD_SCRIPT_LINES.slice(1)).join("\n")}\n\nRefrain: You are calm.` } }],
          usage: { cost: 0.001 },
        }));
      }
      res.statusCode = 404;
      res.end("{}");
    });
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

describe("AT-3 (397): writeAdultScript title selection", () => {
  it("prefers a valid title from the script without calling the title model", async () => {
    const { writeAdultScript } = await import("@/lib/server/writer");
    const result = await writeAdultScript({
      key: "test",
      want: "I want to feel calm",
      name: "Alex",
      variant: 0,
      attemptId: "at3-test",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.script.title).toBe("I am calm");
      expect(TITLE_MODEL_CALLED).toEqual([]);
    }
  });

  it("uses adultTitleModel when the script has no title", async () => {
    includeScriptTitle = false;
    // Load after beforeAll configures the server URL read at module initialization.
    const { writeAdultScript } = await import("@/lib/server/writer");
    const result = await writeAdultScript({
      key: "test",
      want: "I want to feel calm",
      name: "Alex",
      variant: 0,
      attemptId: "at3-fallback-test",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.script.title).toBe("I AM CALM AND AT PEACE");
      expect(TITLE_MODEL_CALLED).toEqual(["adult/title-model"]);
    }
  });

  it("title does not appear in spoken script lines", async () => {
    const { writeAdultScript } = await import("@/lib/server/writer");
    const result = await writeAdultScript({
      key: "test",
      want: "I want to feel calm",
      name: "Alex",
      variant: 0,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.script.lines.join(" ")).not.toMatch(/Title:/i);
    }
  });
});
