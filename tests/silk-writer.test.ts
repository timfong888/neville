// Integration tests for writeAdultScript + Silk (issue #717).
// Tests that check Silk IS called (or its result is handled) FAIL on main because
// writer.ts has no Silk integration there. Negative-guard tests (Silk never called)
// also fail on main when checking via callSilk spy if writer.ts doesn't import silk.ts.
//
// These tests use a vi.mock for @/lib/server/silk so a live Silk endpoint is not needed
// and so the spy can be exercised without a real key.
import { createServer, type Server } from "node:http";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const SILK_MODEL_ID = "deepseek-v4.1-flash-1017-uncensored";

// ── Shared silk mock ─────────────────────────────────────────────────────────
// All describe blocks in this file share ONE mock. Per-test behavior is controlled
// via mockReturnValue / mockResolvedValue in beforeEach.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const silkEnabledMock = vi.fn(() => true) as any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const silkApiKeyMock = vi.fn(() => "sk-test-key" as string | undefined) as any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const callSilkMock = vi.fn() as any;

vi.mock("@/lib/server/silk", () => ({
  silkEnabled: silkEnabledMock,
  silkApiKey: silkApiKeyMock,
  callSilk: callSilkMock,
  SILK_MODEL: SILK_MODEL_ID,
  silkCost: (p: number, c: number) => (p * 0.24 + c * 0.90) / 1_000_000,
}));

// ── Shared limits mock (empty adultScriptModels so Silk is the only path tried) ──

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
    scriptModels: ["test-std-model"],
    scriptReasoningEffort: "low",
    scriptMaxTokens: 3000,
    scriptTimeoutMs: 10000,
    scriptTryTimeoutMs: 8000,
    vetModels: ["test-vet"],
    adultScriptModels: [],
    adultTtsFallback: [],
    nameEveryWords: 50,
    nameMin: 2,
    nameMax: 3,
    minGapWords: 10,
    silkEnabled: true,
  },
}));

vi.mock("@/lib/adult/outputGate", () => ({ classifyScript: () => ({ verdict: "allow" }) }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));
vi.mock("@/lib/server/titleWriter", () => ({
  generateIAmTitle: async () => ({ title: undefined, costUsd: null }),
}));
vi.mock("@/lib/server/namePlacement", () => ({
  applyNamePass: async (_key: unknown, lines: string[]) => ({ lines }),
}));

// Base limits shared by vi.doMock blocks that need resetModules (tests 8 & 9).
// Cannot be used in top-level vi.mock() above — that call is hoisted before variables.
const BASE_LIMITS_OVERRIDABLE = {
  generationEnabled: true,
  spendCeilingUsd: 10,
  perIpPerDay: 6,
  globalPerDay: 150,
  maxWantChars: 280,
  maxScriptChars: 800,
  scriptMinLines: 2,
  scriptMinWords: 10,
  scriptModels: ["test-std-model"],
  scriptReasoningEffort: "low",
  scriptMaxTokens: 3000,
  scriptTimeoutMs: 10000,
  scriptTryTimeoutMs: 8000,
  vetModels: ["test-vet"],
  adultScriptModels: [] as string[],
  adultTtsFallback: [] as never[],
  nameEveryWords: 50,
  nameMin: 2,
  nameMax: 3,
  minGapWords: 10,
  silkEnabled: true,
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function setupDynamicMocks(opts: { limitsOverride?: Record<string, unknown>; titleWriter?: any }) {
  vi.doMock("@/lib/server/silk", () => ({
    silkEnabled: () => true,
    silkApiKey: () => "sk-test-key",
    callSilk: vi.fn().mockResolvedValue({ ok: true, text: GOOD_LINES.join("\n") + "\n\nRefrain: You are whole.", costUsd: 0.0001 }),
    SILK_MODEL: SILK_MODEL_ID,
    silkCost: (p: number, c: number) => (p * 0.24 + c * 0.90) / 1_000_000,
  }));
  vi.doMock("@/config/limits.json", () => ({ default: { ...BASE_LIMITS_OVERRIDABLE, ...opts.limitsOverride } }));
  vi.doMock("@/lib/adult/outputGate", () => ({ classifyScript: () => ({ verdict: "allow" }) }));
  vi.doMock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));
  vi.doMock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));
  vi.doMock("@/lib/server/titleWriter", () => ({
    generateIAmTitle: opts.titleWriter ?? (async () => ({ title: undefined, costUsd: null })),
  }));
  vi.doMock("@/lib/server/namePlacement", () => ({ applyNamePass: async (_key: unknown, lines: string[]) => ({ lines }) }));
  vi.doMock("server-only", () => ({}));
}

// OpenRouter server for the standard writeScript path
let orServer: Server;

const GOOD_LINES = [
  "You are a confident adult in a room full of light.",
  "Every step you take is sure and unhurried.",
  "You are twenty-five years old, fully present.",
  "The world waits for you to speak.",
  "Your voice carries warmth and certainty.",
  "You are whole and completely at ease.",
  "Nothing is missing from this moment.",
  "It is done.",
];

const GOOD_RESPONSE = {
  choices: [{ message: { content: GOOD_LINES.join("\n") + "\n\nRefrain: You are whole." } }],
  usage: { prompt_tokens: 80, completion_tokens: 120 },
};

beforeAll(async () => {
  // OpenRouter stand-in: serves /models and /chat/completions for writeScript.
  orServer = createServer((req, res) => {
    if (req.url?.startsWith("/models")) {
      return res.end(JSON.stringify({ data: [{ id: "test-std-model" }] }));
    }
    if (req.url?.startsWith("/chat/completions")) {
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({
        choices: [{ message: { content: GOOD_LINES.join("\n") + "\n\nRefrain: You are whole." } }],
        usage: { cost: 0.001 },
      }));
    }
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise<void>((r) => orServer.listen(0, "127.0.0.1", r));
  const addr = orServer.address() as { port: number };
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${addr.port}`;
  process.env.OPENROUTER_API_KEY = "test-or-key";
});

afterAll(() => {
  orServer.close();
  delete process.env.OPENROUTER_BASE_URL;
  delete process.env.OPENROUTER_API_KEY;
});

beforeEach(() => {
  callSilkMock.mockClear();
  silkEnabledMock.mockReturnValue(true);
  silkApiKeyMock.mockReturnValue("sk-test-key");
  callSilkMock.mockResolvedValue({ ok: true, text: GOOD_LINES.join("\n"), costUsd: 0.0001 });
});

// ── 1. silkEnabled=false → callSilk never called ─────────────────────────────

describe("writeAdultScript — silkEnabled=false: callSilk never called", () => {
  beforeEach(() => { silkEnabledMock.mockReturnValue(false); });

  it("does not call callSilk when silkEnabled returns false", async () => {
    const { writeAdultScript } = await import("@/lib/server/writer");
    await writeAdultScript({ key: "test-or-key", want: "I want to feel confident", name: "", variant: 0, attemptId: "flag-off" });
    expect(callSilkMock).not.toHaveBeenCalled();
  });

  it("returns {ok:false, reason:'no_model'} (no adult models + silk disabled)", async () => {
    const { writeAdultScript } = await import("@/lib/server/writer");
    const r = await writeAdultScript({ key: "test-or-key", want: "I want to feel confident", name: "", variant: 0, attemptId: "flag-off-2" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("no_model");
  });
});

// ── 2. No SILK_API_KEY → callSilk never called ───────────────────────────────

describe("writeAdultScript — no silkApiKey: callSilk never called", () => {
  beforeEach(() => { silkApiKeyMock.mockReturnValue(undefined); });

  it("does not call callSilk when silkApiKey returns undefined", async () => {
    const { writeAdultScript } = await import("@/lib/server/writer");
    await writeAdultScript({ key: "test-or-key", want: "I want to feel powerful", name: "", variant: 0, attemptId: "no-key" });
    expect(callSilkMock).not.toHaveBeenCalled();
  });
});

// ── 3. 503 from Silk → no_model ───────────────────────────────────────────────

describe("writeAdultScript — 503 from Silk falls through to no_model", () => {
  beforeEach(() => {
    callSilkMock.mockResolvedValue({ ok: false, reason: "http_status", status: 503 });
  });

  it("returns {ok:false, reason:'no_model'} when Silk returns 503", async () => {
    const { writeAdultScript } = await import("@/lib/server/writer");
    const r = await writeAdultScript({ key: "test-or-key", want: "I want to feel grounded", name: "", variant: 0, attemptId: "silk-503" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("no_model");
  });

  it("callSilk was called once (Silk was attempted)", async () => {
    const { writeAdultScript } = await import("@/lib/server/writer");
    await writeAdultScript({ key: "test-or-key", want: "I want to feel grounded", name: "", variant: 0, attemptId: "silk-503-b" });
    expect(callSilkMock).toHaveBeenCalledTimes(1);
  });
});

// ── 4. Silk success → ok:true with SILK_MODEL ────────────────────────────────

describe("writeAdultScript — Silk success returns script with SILK_MODEL", () => {
  it("returns {ok:true} with model=SILK_MODEL when Silk succeeds", async () => {
    const { writeAdultScript } = await import("@/lib/server/writer");
    const r = await writeAdultScript({ key: "test-or-key", want: "I want to feel powerful", name: "", variant: 0, attemptId: "silk-ok" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.script.model).toBe(SILK_MODEL_ID);
      expect(r.script.source).toBe("model");
      expect(r.script.lines.length).toBeGreaterThan(0);
    }
  });

  it("callSilk is called once per writeAdultScript invocation", async () => {
    const { writeAdultScript } = await import("@/lib/server/writer");
    await writeAdultScript({ key: "test-or-key", want: "I want to feel powerful", name: "", variant: 0, attemptId: "silk-once" });
    expect(callSilkMock).toHaveBeenCalledTimes(1);
  });
});

// ── 5. writeScript (standard / kids path) never calls callSilk ───────────────

describe("writeScript — standard path never calls callSilk", () => {
  it("does not call callSilk even with silkEnabled=true", async () => {
    const { writeScript } = await import("@/lib/server/writer");
    await writeScript({ key: "test-or-key", want: "I want to feel calm", name: "", variant: 0, attemptId: "std-no-silk" });
    expect(callSilkMock).not.toHaveBeenCalled();
  });
});

// ── 6. Log lines from Silk path contain no key and no script text ─────────────

describe("writeAdultScript — Silk log lines contain no key and no script text", () => {
  const UNIQUE_SCRIPT = "UNIQUE_SILK_SCRIPT_LINE_MUST_NOT_APPEAR_IN_LOGS";
  const SECRET_KEY = "sk-test-key";

  beforeEach(() => {
    callSilkMock.mockResolvedValue({
      ok: true,
      text: `${UNIQUE_SCRIPT}\nYou are whole as an adult aged 25.\nYou are calm and clear.\nYou hold the moment.\nYou are strong.\nYou are free.\nYou are present.\nIt is done.`,
      costUsd: 0.0001,
    });
    silkApiKeyMock.mockReturnValue(SECRET_KEY);
  });

  it("log lines emitted by writeAdultScript contain no key and no script text", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const { writeAdultScript } = await import("@/lib/server/writer");
    await writeAdultScript({ key: SECRET_KEY, want: "I want to feel powerful", name: "", variant: 0, attemptId: "log-safe" });

    const all = [...infoSpy.mock.calls, ...warnSpy.mock.calls].flatMap((a) => a).map(String);
    expect(all.every((l) => !l.includes(SECRET_KEY)), "key appeared in logs").toBe(true);
    expect(all.every((l) => !l.includes(UNIQUE_SCRIPT)), "script text appeared in logs").toBe(true);

    infoSpy.mockRestore();
    warnSpy.mockRestore();
  });
});

// ── 7. Ledger dedup: one entry per attempt_id+kind+route ─────────────────────

describe("ledger dedup — one entry recorded per model call", () => {
  it("records only one [ledger] entry when record() is called twice with the same key", async () => {
    vi.doMock("server-only", () => ({}));
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const { record, setLedger, MemoryLedger } = await import("@/lib/server/ledger");
    const store = new MemoryLedger();
    setLedger(store);

    await record({ route: "manifest", kind: "script", source: "model", model: SILK_MODEL_ID, chars: 200, estUsd: 0.001, attempt_id: "dedup-1" });
    await record({ route: "manifest", kind: "script", source: "model", model: SILK_MODEL_ID, chars: 200, estUsd: 0.001, attempt_id: "dedup-1" });

    const ledgerLines = infoSpy.mock.calls.filter((c) => c[0] === "[ledger]");
    expect(ledgerLines.length).toBe(1);
    expect(JSON.parse(String(ledgerLines[0]?.[1]))).toMatchObject({ model: SILK_MODEL_ID, kind: "script" });

    infoSpy.mockRestore();
  });
});

// ── 8. Silk success aggregates prior OpenRouter spend ────────────────────────
// When an OpenRouter adult model returns a billed but unusable response, its cost
// is accumulated in `cost`. A subsequent Silk success must report cost + sr.costUsd,
// not sr.costUsd alone.

describe("writeAdultScript — Silk success aggregates prior OpenRouter cost", () => {
  let billedOrServer: ReturnType<typeof createServer>;

  beforeAll(async () => {
    // Returns a billed but content-less response — text has no refrain so lines === null.
    billedOrServer = createServer((req, res) => {
      if (req.url?.startsWith("/models")) {
        return res.end(JSON.stringify({ data: [{ id: "or-adult-billed" }] }));
      }
      if (req.url?.startsWith("/chat/completions")) {
        res.setHeader("Content-Type", "application/json");
        return res.end(JSON.stringify({
          choices: [{ message: { content: "too short" } }],
          usage: { cost: 0.002 },
        }));
      }
      res.statusCode = 404;
      res.end("{}");
    });
    await new Promise<void>((r) => billedOrServer.listen(0, "127.0.0.1", r));
    const addr = billedOrServer.address() as { port: number };
    process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(() => new Promise<void>((resolve) => {
    billedOrServer.close(() => resolve());
    process.env.OPENROUTER_BASE_URL = "";
  }));

  beforeEach(() => {
    vi.resetModules();
    setupDynamicMocks({ limitsOverride: { adultScriptModels: ["or-adult-billed"] } });
  });

  afterEach(() => { vi.resetModules(); });

  it("script.costUsd includes prior OpenRouter spend plus Silk cost", async () => {
    const { writeAdultScript } = await import("@/lib/server/writer");
    const r = await writeAdultScript({ key: "test-or-key", want: "I want to feel powerful", name: "", variant: 0, attemptId: "cost-agg" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      // 0.002 from OR (billed, unusable) + 0.0001 from Silk
      expect(r.script.costUsd).toBeCloseTo(0.0021, 6);
    }
  });
});

// ── 9. Silk success calls the adult-title generation path ────────────────────
// A successful Silk script must go through the same adultTitleModel title step
// that OpenRouter adult scripts use. Silk is not used for titles.

describe("writeAdultScript — Silk success invokes adultTitleModel title generation", () => {
  let generateIAmTitleSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.resetModules();
    generateIAmTitleSpy = vi.fn().mockResolvedValue({ title: "A Confident Step", costUsd: null });
    setupDynamicMocks({
      limitsOverride: { adultTitleModel: "or-title-model" },
      titleWriter: generateIAmTitleSpy,
    });
  });

  afterEach(() => { vi.resetModules(); });

  it("calls generateIAmTitle once when adultTitleModel is set and Silk succeeds", async () => {
    const { writeAdultScript } = await import("@/lib/server/writer");
    const r = await writeAdultScript({ key: "test-or-key", want: "I want to feel powerful", name: "", variant: 0, attemptId: "silk-title" });
    expect(r.ok).toBe(true);
    expect(generateIAmTitleSpy).toHaveBeenCalledTimes(1);
  });

  it("script.title is set from adultTitleModel result when Silk succeeds", async () => {
    const { writeAdultScript } = await import("@/lib/server/writer");
    const r = await writeAdultScript({ key: "test-or-key", want: "I want to feel powerful", name: "", variant: 0, attemptId: "silk-title-2" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.script.title).toBe("A Confident Step");
    }
  });
});

// ── 10. Silk output_gate rejection preserves billed cost ─────────────────────
// When Silk returns a billed response but classifyScript refuses it, the
// resulting ok:false must carry costUsd so the manifest can record the spend.

describe("writeAdultScript — Silk output_gate rejection carries costUsd", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doMock("@/lib/server/silk", () => ({
      silkEnabled: () => true,
      silkApiKey: () => "sk-test-key",
      callSilk: vi.fn().mockResolvedValue({ ok: true, text: GOOD_LINES.join("\n") + "\n\nRefrain: You are whole.", costUsd: 0.0003 }),
      SILK_MODEL: SILK_MODEL_ID,
      silkCost: (p: number, c: number) => (p * 0.24 + c * 0.90) / 1_000_000,
    }));
    vi.doMock("@/config/limits.json", () => ({ default: { ...BASE_LIMITS_OVERRIDABLE } }));
    vi.doMock("@/lib/adult/outputGate", () => ({ classifyScript: () => ({ verdict: "refuse", category: "adult_extreme" }) }));
    vi.doMock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));
    vi.doMock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));
    vi.doMock("@/lib/server/titleWriter", () => ({ generateIAmTitle: async () => ({ title: undefined, costUsd: null }) }));
    vi.doMock("@/lib/server/namePlacement", () => ({ applyNamePass: async (_key: unknown, lines: string[]) => ({ lines }) }));
    vi.doMock("server-only", () => ({}));
  });

  afterEach(() => { vi.resetModules(); });

  it("returns ok:false reason:output_gate with costUsd set to sr.costUsd when no prior OR spend", async () => {
    const { writeAdultScript } = await import("@/lib/server/writer");
    const r = await writeAdultScript({ key: "test-or-key", want: "I want to feel powerful", name: "", variant: 0, attemptId: "gate-cost" });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("output_gate");
      expect(r.costUsd).toBeCloseTo(0.0003, 6);
    }
  });
});

// ── 11. Silk unusable_reply preserves billed cost via template() ─────────────
// When Silk returns a billed response whose text cannot be parsed into lines,
// the cost must flow through template() so it appears in the no_model return.

describe("writeAdultScript — Silk unusable_reply preserves costUsd in no_model", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doMock("@/lib/server/silk", () => ({
      silkEnabled: () => true,
      silkApiKey: () => "sk-test-key",
      // text without a Refrain → splitRefrain returns null → lines === null → unusable_reply
      callSilk: vi.fn().mockResolvedValue({ ok: true, text: "too short", costUsd: 0.0002 }),
      SILK_MODEL: SILK_MODEL_ID,
      silkCost: (p: number, c: number) => (p * 0.24 + c * 0.90) / 1_000_000,
    }));
    vi.doMock("@/config/limits.json", () => ({ default: { ...BASE_LIMITS_OVERRIDABLE } }));
    vi.doMock("@/lib/adult/outputGate", () => ({ classifyScript: () => ({ verdict: "allow" }) }));
    vi.doMock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));
    vi.doMock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));
    vi.doMock("@/lib/server/titleWriter", () => ({ generateIAmTitle: async () => ({ title: undefined, costUsd: null }) }));
    vi.doMock("@/lib/server/namePlacement", () => ({ applyNamePass: async (_key: unknown, lines: string[]) => ({ lines }) }));
    vi.doMock("server-only", () => ({}));
  });

  afterEach(() => { vi.resetModules(); });

  it("returns ok:false reason:no_model with costUsd set to sr.costUsd for unparseable Silk reply", async () => {
    const { writeAdultScript } = await import("@/lib/server/writer");
    const r = await writeAdultScript({ key: "test-or-key", want: "I want to feel powerful", name: "", variant: 0, attemptId: "unusable-cost" });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("no_model");
      expect(r.costUsd).toBeCloseTo(0.0002, 6);
    }
  });
});

// ── 12. Billed Silk failure is ledgered before the refund ─────────────────────
// When Silk returns a billed response but output_gate refuses it, record() must
// fire BEFORE returning ok:false so the spend is captured even if the caller
// never sees an ok:true script to ledger.

describe("writeAdultScript — billed Silk output_gate is ledgered before returning ok:false", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doMock("@/lib/server/silk", () => ({
      silkEnabled: () => true,
      silkApiKey: () => "sk-test-key",
      callSilk: vi.fn().mockResolvedValue({ ok: true, text: GOOD_LINES.join("\n") + "\n\nRefrain: You are whole.", costUsd: 0.0003 }),
      SILK_MODEL: SILK_MODEL_ID,
      silkCost: (p: number, c: number) => (p * 0.24 + c * 0.90) / 1_000_000,
    }));
    vi.doMock("@/config/limits.json", () => ({ default: { ...BASE_LIMITS_OVERRIDABLE } }));
    vi.doMock("@/lib/adult/outputGate", () => ({ classifyScript: () => ({ verdict: "refuse", category: "adult_extreme" }) }));
    vi.doMock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));
    vi.doMock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));
    vi.doMock("@/lib/server/titleWriter", () => ({ generateIAmTitle: async () => ({ title: undefined, costUsd: null }) }));
    vi.doMock("@/lib/server/namePlacement", () => ({ applyNamePass: async (_key: unknown, lines: string[]) => ({ lines }) }));
    vi.doMock("server-only", () => ({}));
  });

  afterEach(() => { vi.resetModules(); });

  it("emits a [ledger] entry with ok:false before returning output_gate when route is provided", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const { writeAdultScript } = await import("@/lib/server/writer");
    const r = await writeAdultScript({ key: "test-or-key", want: "I want to feel powerful", name: "", variant: 0, attemptId: "gate-ledger-1", route: "manifest" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("output_gate");
    const ledgerLines = infoSpy.mock.calls.filter((c) => c[0] === "[ledger]");
    expect(ledgerLines.length).toBeGreaterThanOrEqual(1);
    const entry = JSON.parse(String(ledgerLines[0]?.[1]));
    expect(entry).toMatchObject({ model: SILK_MODEL_ID, kind: "script", ok: false, estUsd: 0.0003 });
    infoSpy.mockRestore();
  });

  it("does not ledger when route is omitted (caller is responsible)", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const { writeAdultScript } = await import("@/lib/server/writer");
    await writeAdultScript({ key: "test-or-key", want: "I want to feel powerful", name: "", variant: 0, attemptId: "gate-ledger-2" });
    const ledgerLines = infoSpy.mock.calls.filter((c) => c[0] === "[ledger]");
    expect(ledgerLines.length).toBe(0);
    infoSpy.mockRestore();
  });
});
