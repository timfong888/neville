// AT-397: "I AM" title generation – unit and acceptance tests for the title writer.
// AT-1 (eval): run evals/titles.eval.ts with a real key to verify 20 scripts.
// AT-2: model failure → fallback title + one log line (idempotent).
// Regression: validateIAmTitle rejects anything that is not "I AM <STATEMENT>" in caps.
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { validateIAmTitle, buildFallbackIAmTitle } from "@/lib/server/titleWriter";

vi.mock("server-only", () => ({}));

describe("validateIAmTitle – format guard (regression: fails without this check)", () => {
  it("accepts correct I AM titles", () => {
    expect(validateIAmTitle("I AM CALM AND CONFIDENT")).toBe(true);
    expect(validateIAmTitle("I AM ENOUGH")).toBe(true);
    expect(validateIAmTitle("I AM WORTHY OF GREAT LOVE")).toBe(true);
    expect(validateIAmTitle("I AM FINANCIALLY FREE AND AT EASE")).toBe(true);
    expect(validateIAmTitle("I AM STRONG")).toBe(true);
    // exactly 8 words after I AM is the max → valid
    expect(validateIAmTitle("I AM A B C D E F G H")).toBe(true);
    // 9 words after I AM exceeds the limit → invalid
    expect(validateIAmTitle("I AM A B C D E F G H I")).toBe(false);
  });

  it("rejects titles not starting with I AM", () => {
    expect(validateIAmTitle("I am calm")).toBe(false); // must be uppercase
    expect(validateIAmTitle("CALM AND CONFIDENT")).toBe(false);
    expect(validateIAmTitle("YOU ARE CALM")).toBe(false);
    expect(validateIAmTitle("I AM")).toBe(false); // nothing after I AM
  });

  it("rejects trailing punctuation", () => {
    expect(validateIAmTitle("I AM CALM.")).toBe(false);
    expect(validateIAmTitle("I AM CALM!")).toBe(false);
    expect(validateIAmTitle("I AM CALM,")).toBe(false);
  });

  it("rejects mixed case", () => {
    expect(validateIAmTitle("I AM Calm")).toBe(false);
    expect(validateIAmTitle("I AM calm and confident")).toBe(false);
  });
});

describe("buildFallbackIAmTitle – provides a readable fallback", () => {
  it("builds an I AM title when given a script", () => {
    const lines = [
      "You breathe slowly and feel at ease.",
      "The warmth in your chest is steady.",
      "It is done.",
    ];
    const title = buildFallbackIAmTitle(lines);
    expect(title).toMatch(/^I AM /);
    expect(title).toBe(title.toUpperCase());
    expect(title).not.toMatch(/[.!?,;:]$/);
  });

  it("skips the closing line and uses the first content line", () => {
    const title = buildFallbackIAmTitle(["It is done.", "You are free and at peace."]);
    expect(title).toMatch(/^I AM /);
    expect(title).not.toBe("I AM IT IS DONE");
    expect(title).toBe("I AM FREE AND AT PEACE");
  });

  it("does not clip a long or incomplete statement", () => {
    expect(buildFallbackIAmTitle(["You are calm and at ease in every room you enter."]))
      .toBe("I AM ENOUGH EXACTLY AS I AM");
    expect(buildFallbackIAmTitle(["You are breathing in the"]))
      .toBe("I AM ENOUGH EXACTLY AS I AM");
  });

  it("returns a valid complete affirmation even without script content", () => {
    const title = buildFallbackIAmTitle([]);
    expect(validateIAmTitle(title)).toBe(true);
    expect(title).toBe("I AM ENOUGH EXACTLY AS I AM");
  });
});

// AT-2: model failure → fallback + one log line (idempotent)
describe("AT-2: generateIAmTitle – model failure path", () => {
  let server: Server;
  let warnCalls: unknown[][];
  let requests = 0;

  beforeAll(async () => {
    server = createServer((_req, res) => {
      requests++;
      res.statusCode = 500;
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

  beforeEach(() => {
    requests = 0;
    warnCalls = [];
    vi.spyOn(console, "warn").mockImplementation((...args) => { warnCalls.push(args); });
  });

  it("returns a fallback title when the model returns 500", async () => {
    vi.resetModules();
    const { generateIAmTitle } = await import("@/lib/server/titleWriter");
    const lines = ["You are calm and clear.", "The warmth is real.", "It is done."];
    const result = await generateIAmTitle({ key: "test", lines, model: "test/model", attemptId: "at2-500-" + Math.random().toString(36).slice(2) });
    expect(result.title).toMatch(/^I AM /);
    expect(result.source).toBe("fallback");
    expect(result.title).toBe(result.title.toUpperCase());
  });

  it("does not start optional title work after the script deadline", async () => {
    vi.resetModules();
    const { generateIAmTitle } = await import("@/lib/server/titleWriter");
    const result = await generateIAmTitle({
      key: "test", lines: ["You are calm.", "It is done."], model: "test/model", timeoutMs: 0,
    });
    expect(result.source).toBe("fallback");
    expect(requests).toBe(0);
  });

  it("AT-2: logs [title_fallback] exactly once per attempt id (idempotent)", async () => {
    vi.resetModules();
    const { generateIAmTitle } = await import("@/lib/server/titleWriter");
    const lines = ["You are free.", "It is done."];
    const id = "at2-idempotent-" + Math.random().toString(36).slice(2);

    await generateIAmTitle({ key: "test", lines, model: "test/model", attemptId: id });
    await generateIAmTitle({ key: "test", lines, model: "test/model", attemptId: id });

    const fallbackLogs = warnCalls.filter((args) =>
      typeof args[0] === "string" && args[0].includes("[title_fallback]")
    );
    expect(fallbackLogs.length).toBe(1); // idempotent: same attempt id logs once
  });
});
