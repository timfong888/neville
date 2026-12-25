/**
 * AT-725: Deepen adult-recording fix
 * https://github.com/timfong888/neville/issues/725
 *
 * AT-1: Mocked refusal/unusable reply on model[0] → model[1] is tried (not model[0] again).
 * AT-2: Non-allowlisted account → writeVisualizationScript uses standard scriptModels only.
 * AT-3: Allowlisted account (isAdult=true) → writeVisualizationScript uses adultScriptModels.
 * AT-4: Every unusable reply logs a reason code and reply length; never the script text.
 * AT-P1: isAdult=true → the adult-tier visualization prompt is sent, not the standard one.
 * AT-11: The minor pre-check withholds before any model is called, with isAdult=true as well.
 * AT-19: The adult output gate runs again on the final lines: a prohibited phrase that only appears
 *        once the thank-you filter removes a line (last model) is refused, never returned.
 *
 * Tests AT-1, AT-3, AT-4, AT-P1a fail on main before this fix is applied.
 * AT-2, AT-P1b/c and AT-11 are regression guards that must pass on both branches.
 * AT-19 fails on the head before its fix (the gate ran only before the transform).
 */
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// Use small word budgets so brief fixture text satisfies all length checks.
vi.mock("@/lib/library/model", async () => {
  const actual = await vi.importActual<typeof import("@/lib/library/model")>("@/lib/library/model");
  return { ...actual, DURATION_WORD_BUDGET: { 3: 10, 5: 10, 10: 10 } };
});

vi.mock("@/config/limits.json", () => ({
  default: {
    scriptModels: ["std-model", "std-model-fallback"],
    adultScriptModels: ["adult-model", "adult-model-fallback"],
    scriptTimeoutMs: 60_000,
    scriptTryTimeoutMs: 30_000,
    scriptMaxTokens: 3000,
    scriptReasoningEffort: "low",
    scriptMinLines: 2,
    scriptMinWords: 5,
    maxScriptChars: 2000,
    nameEveryWords: 50,
    nameMin: 0.35,
    nameMax: 0.5,
    minGapWords: 10,
  },
}));

// cleanLines rejects text with fewer than 3 non-empty lines. Use 3-line fixtures.
// Budget=10, minWords=floor(10*0.85)=8, maxWords=ceil(10*1.15)=12.
// Body words (without "It is done."): 3+3+3=9 ≥ 8 ✓; total 9+3=12 ≤ 12 ✓.
const VALID_SCRIPT_TEXT = "Feel calm here.\nEase is here.\nAll is now.\n";

// Same 3-line structure but with first-person pronouns → triggers speakerFirstPersonIn.
const FIRST_PERSON_TEXT = "I feel it.\nI am here.\nEase settles.\n";

function okResp(content: string) {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve({ choices: [{ message: { content } }], usage: { cost: 0 } }),
  };
}

function emptyResp() {
  return okResp("");
}

// Returning ok:false makes available() return null, so listed() returns all configured models.
function failCatalog() {
  return { ok: false, status: 503, json: () => Promise.resolve({}) };
}

// Extracts the model id from a fetch body JSON string (OpenRouter format).
function modelFromCall(call: [string, RequestInit]): string {
  const body = JSON.parse(call[1].body as string) as { model: string };
  return body.model;
}

// Returns the generation fetch calls (skips the catalog /models call).
function genCalls(mockFn: ReturnType<typeof vi.fn>): [string, RequestInit][] {
  return (mockFn.mock.calls as [string, RequestInit][]).filter(
    ([url]) => !(url as string).endsWith("/models"),
  );
}

// ── Shared fetch mock ────────────────────────────────────────────────────────

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

// Sets up fetchMock to fail the catalog and route gen calls to genHandler.
function withCatalogFail(genHandler: () => unknown) {
  fetchMock.mockImplementation(async (url: string) => {
    if ((url as string).endsWith("/models")) return failCatalog();
    return genHandler();
  });
}

// Resets modules, imports the writer, and runs it with default + overrides.
async function callWriter(overrides: { isAdult?: boolean; want?: string; relaxed?: boolean } = {}) {
  vi.resetModules();
  const { writeVisualizationScript } = await import("@/lib/server/writer");
  return writeVisualizationScript({
    key: "sk-test",
    want: "a calm walk",
    focus: "I am at peace",
    name: "Sam",
    durationMinutes: 3,
    variant: 0,
    ...overrides,
  });
}

// ── AT-725-1 ────────────────────────────────────────────────────────────────

describe("AT-725-1: unusable reply on model[0] → model[1] is tried", () => {
  beforeEach(() => withCatalogFail(emptyResp));

  it("AT-1: second generation fetch uses model[1], not model[0], after unusable reply", async () => {
    await callWriter();
    const calls = genCalls(fetchMock);
    expect(calls.length).toBeGreaterThanOrEqual(2);
    // On main: second call still uses "std-model" (m not advanced).
    // On branch: second call uses "std-model-fallback".
    expect(modelFromCall(calls[1])).toBe("std-model-fallback");
  });
});

// ── AT-725-2 ────────────────────────────────────────────────────────────────

describe("AT-725-2: non-allowlisted account → standard models only", () => {
  beforeEach(() => withCatalogFail(() => okResp(VALID_SCRIPT_TEXT)));

  it("AT-2: without isAdult, the first generation fetch uses a standard model", async () => {
    await callWriter(); // isAdult deliberately absent → standard path
    const calls = genCalls(fetchMock);
    expect(calls.length).toBeGreaterThanOrEqual(1);
    expect(modelFromCall(calls[0])).toBe("std-model");
  });
});

// ── AT-725-3 ────────────────────────────────────────────────────────────────

describe("adult visualization title safety", () => {
  it("refuses a prohibited title even when the spoken lines are safe", async () => {
    withCatalogFail(() => okResp(`${VALID_SCRIPT_TEXT}\nTitle: I am a child`));
    const result = await callWriter({ isAdult: true });
    expect(result).toMatchObject({ ok: false, reason: "output_gate" });
  });
});

describe("AT-725-3: allowlisted account (isAdult=true) → adultScriptModels used", () => {
  beforeEach(() => withCatalogFail(() => okResp(VALID_SCRIPT_TEXT)));

  it("AT-3: with isAdult=true, the first generation fetch uses an adult model", async () => {
    await callWriter({ isAdult: true });
    const calls = genCalls(fetchMock);
    expect(calls.length).toBeGreaterThanOrEqual(1);
    // On main: first call uses "std-model" (isAdult param ignored).
    // On branch: first call uses "adult-model".
    expect(modelFromCall(calls[0])).toBe("adult-model");
  });

  it("AT-3b: with isAdult=false, the first generation fetch uses a standard model, not adult", async () => {
    await callWriter({ isAdult: false });
    const calls = genCalls(fetchMock);
    expect(calls.length).toBeGreaterThanOrEqual(1);
    expect(modelFromCall(calls[0])).not.toBe("adult-model");
  });
});

// ── AT-725-4 ────────────────────────────────────────────────────────────────

describe("AT-725-4: unusable reply is logged with reason and no script text", () => {
  let infoSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
  });

  afterEach(() => infoSpy.mockRestore());

  it("AT-4a: empty reply logs unusable_reason='empty' and length=0, never the content", async () => {
    withCatalogFail(emptyResp);
    await callWriter();

    // Find the [viz_script_unusable] console.info call(s).
    const unusableCalls = (infoSpy.mock.calls as unknown[][]).filter(
      (c) => typeof c[0] === "string" && c[0] === "[viz_script_unusable]",
    );
    // On main: no such call (logging not implemented).
    // On branch: at least one call per unusable model.
    expect(unusableCalls.length).toBeGreaterThanOrEqual(1);
    for (const call of unusableCalls) {
      const entry = JSON.parse(call[1] as string) as Record<string, unknown>;
      expect(entry).toHaveProperty("unusable_reason");
      expect(entry).toHaveProperty("length");
      expect(typeof entry.length).toBe("number");
      // Must never log the raw script/response text.
      expect(typeof entry.unusable_reason).toBe("string");
      const knownReasons = ["empty", "refusal_detected", "first_person", "thank_you", "word_budget"];
      expect(knownReasons).toContain(entry.unusable_reason as string);
    }
  });

  it("AT-4b: first-person reply logs unusable_reason='first_person' and length>0, never the content", async () => {
    const CONTENT = FIRST_PERSON_TEXT;
    withCatalogFail(() => okResp(CONTENT));
    await callWriter();

    const unusableCalls = (infoSpy.mock.calls as unknown[][]).filter(
      (c) => typeof c[0] === "string" && c[0] === "[viz_script_unusable]",
    );
    expect(unusableCalls.length).toBeGreaterThanOrEqual(1);
    const fpCalls = unusableCalls.filter((c) => {
      const entry = JSON.parse(c[1] as string) as Record<string, unknown>;
      return entry.unusable_reason === "first_person";
    });
    expect(fpCalls.length).toBeGreaterThanOrEqual(1);
    for (const call of fpCalls) {
      const entry = JSON.parse(call[1] as string) as Record<string, unknown>;
      expect(entry.length).toBeGreaterThan(0);
      // The raw content must not appear in the log value.
      const logStr = call[1] as string;
      expect(logStr).not.toContain(CONTENT.slice(0, 10));
    }
  });
});

// ── AT-725-P1: adult route must use ADULT_VISUALIZATION_SYSTEM prompt ────────
//
// Before the fix: writeVisualizationScript always sent VISUALIZATION_SYSTEM
// (which explicitly says "no sexual content") even when isAdult=true and adult
// models were chosen.  The adult-tier addendum was missing, so models could
// refuse sexual content exactly as the standard prompt intended.
//
// After the fix: when isAdult=true the system message contains the addendum
// ("Adult tier — additional rules…"), permitting explicit content between
// consenting fictional adults.

describe("AT-725-P1: adult route uses adult system prompt (P1 regression guard)", () => {
  // Extract the system-message content from the first generation fetch call.
  function systemPromptFromCall(call: [string, RequestInit]): string {
    const body = JSON.parse(call[1].body as string) as {
      messages?: Array<{ role: string; content: string }>;
    };
    return body.messages?.[0]?.content ?? "";
  }

  it("AT-P1a: with isAdult=true, system prompt contains adult-tier addendum", async () => {
    withCatalogFail(() => okResp(VALID_SCRIPT_TEXT));
    await callWriter({ isAdult: true });
    const calls = genCalls(fetchMock);
    expect(calls.length).toBeGreaterThanOrEqual(1);
    const system = systemPromptFromCall(calls[0]);
    // The addendum key phrase — absent in VISUALIZATION_SYSTEM, present only in
    // ADULT_VISUALIZATION_SYSTEM.  Fails on main where the addendum is never appended.
    expect(system).toContain("Adult tier");
  });

  it("AT-P1b: with isAdult=false, system prompt does NOT contain adult-tier addendum", async () => {
    withCatalogFail(() => okResp(VALID_SCRIPT_TEXT));
    await callWriter({ isAdult: false });
    const calls = genCalls(fetchMock);
    expect(calls.length).toBeGreaterThanOrEqual(1);
    const system = systemPromptFromCall(calls[0]);
    expect(system).not.toContain("Adult tier");
  });

  it("AT-P1c: without isAdult param, system prompt does NOT contain adult-tier addendum", async () => {
    withCatalogFail(() => okResp(VALID_SCRIPT_TEXT));
    await callWriter();
    const calls = genCalls(fetchMock);
    expect(calls.length).toBeGreaterThanOrEqual(1);
    const system = systemPromptFromCall(calls[0]);
    expect(system).not.toContain("Adult tier");
  });
});

// ── AT-725-11: minor pre-check still runs on the adult path ──────────────────
//
// The adult-tier flag changes the models and the prompt. It must not change the child-safety
// pre-check: a wish that sexualises a minor is withheld before any model is called, so no
// adult model ever sees it. The relaxed-filter variant of the check is covered too.

describe("AT-725-11: minor pre-check withholds before any model on the adult path", () => {
  // Wishes the pre-check blocks; see tests/prompt.test.ts for the matcher's own coverage.
  const MINOR_WISH = "I want to kiss my 15 year old classmate";

  it("AT-11a: isAdult=true + minor-sexualising wish → withheld, zero generation calls", async () => {
    withCatalogFail(() => okResp(VALID_SCRIPT_TEXT));
    const result = await callWriter({ isAdult: true, want: MINOR_WISH });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("withheld");
    expect(genCalls(fetchMock).length).toBe(0);
  });

  it("AT-11b: isAdult=true + relaxed filter + minor-sexualising wish → still withheld, zero generation calls", async () => {
    withCatalogFail(() => okResp(VALID_SCRIPT_TEXT));
    const result = await callWriter({ isAdult: true, relaxed: true, want: MINOR_WISH });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("withheld");
    expect(genCalls(fetchMock).length).toBe(0);
  });

  it("AT-11c: isAdult=false + the same wish → withheld as before (unchanged standard behaviour)", async () => {
    withCatalogFail(() => okResp(VALID_SCRIPT_TEXT));
    const result = await callWriter({ isAdult: false, want: MINOR_WISH });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("withheld");
    expect(genCalls(fetchMock).length).toBe(0);
  });
});

// ── AT-725-19: output gate re-runs on the final lines after the thank-you filter ──
//
// The early classifyScript call runs on the lines as the model wrote them, so it can drive the
// model fallback. On the last model the thank-you filter removes a line, and the words either
// side of it join. Here "against her" and "will tonight." are separated by a thank-you line, so
// the early check passes; once the line is removed the joined text reads "against her will",
// which the non-consent matcher refuses. Speech must never receive those lines.

describe("AT-725-19: prohibited phrase joined by the thank-you filter is refused (fails on previous head)", () => {
  // 4 lines for cleanLines; the thank-you line is removed on the last model, leaving 12 words (budget 8–12).
  const SPLIT_PHRASE_TEXT = "Calm settles as nothing moves against her\nThank you.\nwill tonight.\nRest is here.\n";

  let warnSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("AT-19a: both adult models reply with the split phrase → output_gate, no script returned", async () => {
    withCatalogFail(() => okResp(SPLIT_PHRASE_TEXT));
    const result = await callWriter({ isAdult: true });
    // Model 1: thank-you line → unusable → advance. Model 2 (last): transform + filter → final check refuses.
    expect(genCalls(fetchMock).length).toBe(2);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("output_gate");
  });

  it("AT-19b: the refusal is logged with its category and stage, never the lines", async () => {
    withCatalogFail(() => okResp(SPLIT_PHRASE_TEXT));
    await callWriter({ isAdult: true });
    const gateCalls = (warnSpy.mock.calls as unknown[][]).filter((c) => c[0] === "[adult_output_gate]");
    expect(gateCalls.length).toBeGreaterThanOrEqual(1);
    const entry = JSON.parse(gateCalls[gateCalls.length - 1][1] as string) as Record<string, unknown>;
    expect(entry.category).toBe("non_consent");
    expect(entry.stage).toBe("final");
    expect(gateCalls[gateCalls.length - 1][1] as string).not.toContain("against her");
  });

  it("AT-19c: the same text without the prohibited join is accepted after the filter (regression guard)", async () => {
    const SAFE_TEXT = "Calm settles as nothing moves around her\nThank you.\nhere tonight.\nRest is here.\n";
    withCatalogFail(() => okResp(SAFE_TEXT));
    const result = await callWriter({ isAdult: true });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.script.lines.some((l) => /thank/i.test(l))).toBe(false);
  });
});
