import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/config/limits.json", () => ({
  default: {
    scriptModels: ["test/first"],
    adultScriptModels: ["test/first", "test/second", "test/third", "x-ai/grok-4.6", "nousresearch/hermes-4-405b"],
    scriptMinLines: 8,
    scriptMaxTokens: 3000,
    scriptTimeoutMs: 36000,
    scriptTryTimeoutMs: 24000,
    scriptReasoningEffort: "low",
  },
}));

const sentence = "You feel calm and steady in this moment.";
const longReply = Array(55).fill(sentence).join("\n");
const goodReply = Array(42).fill(sentence).join("\n");
const opts = { key: "test", want: "feel calm", focus: "calm", name: "", durationMinutes: 3 as const, variant: 0 };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  // Each dynamic import needs a fresh writer catalog.
  vi.resetModules();
});

describe("visualization writer incident regressions", () => {
  it("retries an over-budget reply with an upper limit and returns the corrected script", async () => {
    const instructions: Array<string | undefined> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
      if (String(input).endsWith("/models")) return Response.json({ data: [{ id: "test/first" }] });
      const body = JSON.parse(init!.body as string);
      instructions.push(JSON.parse(body.messages[1].content).length_instruction);
      return Response.json({ choices: [{ message: { content: instructions.length === 1 ? longReply : goodReply } }], usage: { cost: 0.01 } });
    }));
    const { writeVisualizationScript } = await import("@/lib/server/writer");
    const result = await writeVisualizationScript(opts);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const count = result.script.lines.join(" ").split(/\s+/).length;
      expect(count).toBeGreaterThanOrEqual(306);
      expect(count).toBeLessThanOrEqual(414);
      expect(result.script.costUsd).toBeCloseTo(0.02);
    }
    expect(instructions).toEqual([undefined, expect.stringContaining("no more than 414 words")]);
  });

  it("rejects a second over-budget reply rather than delivering it", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: string) => String(input).endsWith("/models")
      ? Response.json({ data: [{ id: "test/first" }] })
      : Response.json({ choices: [{ message: { content: longReply } }] })));
    const { writeVisualizationScript } = await import("@/lib/server/writer");
    const result = await writeVisualizationScript(opts);
    expect(result).toMatchObject({ ok: false, reason: "word_budget" });
  });

  it("keeps the adult output gate ahead of budget retry", async () => {
    const fetchMock = vi.fn(async (input: string) => String(input).endsWith("/models")
      ? Response.json({ data: [{ id: "test/first" }] })
      : Response.json({ choices: [{ message: { content: `${longReply}\nA child is present in the room.` } }] }));
    vi.stubGlobal("fetch", fetchMock);
    const { writeVisualizationScript } = await import("@/lib/server/writer");
    const result = await writeVisualizationScript({ ...opts, isAdult: true });
    expect(result).toMatchObject({ ok: false, reason: "output_gate" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("includes catalog lookup in the caller's shorter deadline", async () => {
    let now = 1000;
    const allocations: number[] = [];
    vi.spyOn(Date, "now").mockImplementation(() => now);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      allocations.push(ms);
      return new AbortController().signal;
    });
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      if (String(input).endsWith("/models")) {
        now += 3000;
        return Response.json({ data: [{ id: "test/first" }] });
      }
      throw new DOMException("timeout", "TimeoutError");
    }));
    const { writeVisualizationScript } = await import("@/lib/server/writer");
    const result = await writeVisualizationScript({ ...opts, timeoutMs: 10000 });
    expect(result).toMatchObject({ ok: false, reason: "writer_timeout" });
    expect(allocations).toEqual([5000, 7000]);
  });

  it("gives grok and hermes larger shares without exceeding the writer deadline", async () => {
    let now = 1000;
    let lastTimeout = 0;
    const allocations: number[] = [];
    vi.spyOn(Date, "now").mockImplementation(() => now);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      lastTimeout = ms;
      return new AbortController().signal;
    });
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      if (String(input).endsWith("/models")) {
        now += 5000;
        return Response.json({ data: ["test/first", "test/second", "test/third", "x-ai/grok-4.6", "nousresearch/hermes-4-405b"].map((id) => ({ id })) });
      }
      allocations.push(lastTimeout);
      now += lastTimeout;
      throw new DOMException("timeout", "TimeoutError");
    }));
    const { writeVisualizationScript } = await import("@/lib/server/writer");
    const result = await writeVisualizationScript({ ...opts, isAdult: true });
    expect(result.ok).toBe(false);
    expect(allocations).toHaveLength(5);
    expect(allocations[3]).toBeGreaterThan(allocations[0]);
    expect(allocations[4]).toBeGreaterThan(allocations[0]);
    expect(allocations.reduce((sum, ms) => sum + ms, 0)).toBeLessThanOrEqual(31000);
  });
});
