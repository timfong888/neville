/**
 * AT-725: Deepen adult-recording fix
 * https://github.com/timfong888/neville/issues/725
 *
 * AT-1: Mocked refusal/unusable reply on model[0] → model[1] is tried (not model[0] again).
 * AT-2: Non-allowlisted account → writeVisualizationScript uses standard scriptModels only.
 * AT-3: Allowlisted account (isAdult=true) → writeVisualizationScript uses adultScriptModels.
 * AT-4: Every unusable reply logs a reason code and reply length; never the script text.
 *
 * Tests AT-1, AT-3, AT-4 fail on main before this fix is applied.
 * AT-2 is a regression guard that must pass on both branches.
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
    nameMin: 2,
    nameMax: 3,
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

function failCatalog() {
  // Returning ok:false makes available() return null, so listed() returns all configured models.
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

// ── AT-725-1 ────────────────────────────────────────────────────────────────

describe("AT-725-1: unusable reply on model[0] → model[1] is tried", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    // Catalog: fail so all configured models are used.
    fetchMock.mockImplementation(async (url: string) => {
      if ((url as string).endsWith("/models")) return failCatalog();
      return emptyResp(); // All gen calls: empty / unusable
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("AT-1: second generation fetch uses model[1], not model[0], after unusable reply", async () => {
    vi.resetModules();
    const { writeVisualizationScript } = await import("@/lib/server/writer");

    await writeVisualizationScript({
      key: "sk-test",
      want: "a calm walk",
      focus: "I am at peace",
      name: "Sam",
      durationMinutes: 3,
      variant: 0,
    });

    const calls = genCalls(fetchMock);
    expect(calls.length).toBeGreaterThanOrEqual(2);
    const secondModel = modelFromCall(calls[1]);
    // On main: second call still uses "std-model" (m not advanced).
    // On branch: second call uses "std-model-fallback".
    expect(secondModel).toBe("std-model-fallback");
  });
});

// ── AT-725-2 ────────────────────────────────────────────────────────────────

describe("AT-725-2: non-allowlisted account → standard models only", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockImplementation(async (url: string) => {
      if ((url as string).endsWith("/models")) return failCatalog();
      return okResp(VALID_SCRIPT_TEXT);
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("AT-2: without isAdult, the first generation fetch uses a standard model", async () => {
    vi.resetModules();
    const { writeVisualizationScript } = await import("@/lib/server/writer");

    await writeVisualizationScript({
      key: "sk-test",
      want: "a calm walk",
      focus: "I am at peace",
      name: "Sam",
      durationMinutes: 3,
      variant: 0,
      // isAdult deliberately absent → standard path
    });

    const calls = genCalls(fetchMock);
    expect(calls.length).toBeGreaterThanOrEqual(1);
    expect(modelFromCall(calls[0])).toBe("std-model");
  });
});

// ── AT-725-3 ────────────────────────────────────────────────────────────────

describe("AT-725-3: allowlisted account (isAdult=true) → adultScriptModels used", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockImplementation(async (url: string) => {
      if ((url as string).endsWith("/models")) return failCatalog();
      return okResp(VALID_SCRIPT_TEXT);
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("AT-3: with isAdult=true, the first generation fetch uses an adult model", async () => {
    vi.resetModules();
    const { writeVisualizationScript } = await import("@/lib/server/writer");

    await writeVisualizationScript({
      key: "sk-test",
      want: "a calm walk",
      focus: "I am at peace",
      name: "Sam",
      durationMinutes: 3,
      variant: 0,
      isAdult: true,
    });

    const calls = genCalls(fetchMock);
    expect(calls.length).toBeGreaterThanOrEqual(1);
    // On main: first call uses "std-model" (isAdult param ignored).
    // On branch: first call uses "adult-model".
    expect(modelFromCall(calls[0])).toBe("adult-model");
  });

  it("AT-3b: with isAdult=false, the first generation fetch uses a standard model, not adult", async () => {
    vi.resetModules();
    const { writeVisualizationScript } = await import("@/lib/server/writer");

    await writeVisualizationScript({
      key: "sk-test",
      want: "a calm walk",
      focus: "I am at peace",
      name: "Sam",
      durationMinutes: 3,
      variant: 0,
      isAdult: false,
    });

    const calls = genCalls(fetchMock);
    expect(calls.length).toBeGreaterThanOrEqual(1);
    expect(modelFromCall(calls[0])).not.toBe("adult-model");
  });
});

// ── AT-725-4 ────────────────────────────────────────────────────────────────

describe("AT-725-4: unusable reply is logged with reason and no script text", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let infoSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    infoSpy.mockRestore();
  });

  it("AT-4a: empty reply logs unusable_reason='empty' and length=0, never the content", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if ((url as string).endsWith("/models")) return failCatalog();
      return emptyResp();
    });
    vi.resetModules();
    const { writeVisualizationScript } = await import("@/lib/server/writer");

    await writeVisualizationScript({
      key: "sk-test",
      want: "a calm walk",
      focus: "I am at peace",
      name: "Sam",
      durationMinutes: 3,
      variant: 0,
    });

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
    fetchMock.mockImplementation(async (url: string) => {
      if ((url as string).endsWith("/models")) return failCatalog();
      return okResp(CONTENT);
    });
    vi.resetModules();
    const { writeVisualizationScript } = await import("@/lib/server/writer");

    await writeVisualizationScript({
      key: "sk-test",
      want: "a calm walk",
      focus: "I am at peace",
      name: "Sam",
      durationMinutes: 3,
      variant: 0,
    });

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
