// writeScript against a stand-in for OpenRouter: no network, no spend.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import limits from "@/config/limits.json";

vi.mock("server-only", () => ({}));

type Reply = "badrefrain" | "ok" | "thin" | "banned" | "sensual" | "slogan" | "garbage" | `${number}`;
let server: Server;
// The models come from config/limits.json: the tests follow it, never a name.
const [M1, M2] = limits.scriptModels;
let listed = [M1, M2];
/** What each model answers, in turn; the last entry repeats. */
let plan: Record<string, Reply[]> = {};
const asked: Array<{ model: string; user: Record<string, unknown> }> = [];

const GOOD = [
  "Take a slow breath in, and let it go.",
  "You stand on the platform in Kyoto.",
  "The evening light is gold and the air is warm.",
  "Your journey across Japan is complete.",
  "The train doors open and a chime rings out.",
  "A woman in a grey coat steps onto the platform.",
  "Her dark hair is pinned back, her eyes crinkled with a smile.",
  "She is the friend who waited for you, Zorbulon.",
  "She takes your bag and her voice is warm and low.",
  "You hear her laugh and your shoulders drop.",
  "Zorbulon, the glow through the stone arch is gold and clear.",
  "You feel the cool metal of the rail.",
  "Your chest is calm and steady.",
  "The glow above the stairs glows warm and near.",
  "The warmth is natural now, Zorbulon.",
  "It is done.",
].join("\n");

const GARBAGE = "Sorry, I cannot write that: the model's own words";

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.url?.startsWith("/models")) return res.end(JSON.stringify({ data: listed.map((id) => ({ id })) }));
      const body = JSON.parse(raw);
      // Name placement pass sends a single user message; return the input lines unchanged.
      if (!body.messages?.[1]) {
        let passLines: string[] = [];
        try {
          // The actual JSON input is always the last "Input: " segment in the message.
          const inputStr = (body.messages[0].content as string).split("Input: ").at(-1) ?? "{}";
          passLines = (JSON.parse(inputStr) as { lines?: string[] }).lines ?? [];
        } catch {}
        return res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ lines: passLines }) } }] }));
      }
      // Title calls send plain script text, not JSON; detect and handle them.
      let userParsed: Record<string, unknown>;
      try {
        userParsed = JSON.parse(body.messages[1].content);
      } catch {
        // Title generation call: return a valid I AM title and do not add to asked.
        return res.end(JSON.stringify({ choices: [{ message: { content: "I AM CALM AND AT PEACE" } }] }));
      }
      asked.push({ model: body.model, user: userParsed });
      const turns = plan[body.model] ?? ["ok"];
      const reply = turns.length > 1 ? turns.shift()! : turns[0];
      if (/^\d{3}$/.test(reply)) {
        res.statusCode = Number(reply);
        return res.end(JSON.stringify({ error: { message: reply } }));
      }
      // A 200 that is not JSON, and carries text that must never reach a log.
      if (reply === "garbage") return res.end(`${GARBAGE} <html>`);
      const content = reply === "badrefrain" ? GOOD + "\nRefrain: You feel sensual and seductive." : reply === "sensual" ? GOOD.replace("her eyes crinkled with a smile", "her thighs bare and her lips parted") : reply === "slogan" ? GOOD.replace("Take a slow breath in, and let it go.", "You are a magnet for pure attraction.") : reply === "thin" ? "You are calm.\nIt is done." : reply === "banned" ? GOOD.replace("Japan is complete", "Japan builds momentum") : GOOD;
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
});

// Values that must never appear in a log line.
const KEY = "sk-or-test-KEY-4f9a1c";
const NAME = "Zorbulon";

async function write(variant = 0, want = "my journey across Japan", relaxed?: boolean) {
  vi.resetModules();
  asked.length = 0;
  const { writeScript } = await import("@/lib/server/writer");
  return writeScript({ key: KEY, want, name: NAME, variant, ...(relaxed !== undefined ? { relaxed } : {}) });
}

describe("writeScript", () => {
  it("uses the first model's script when it is good", async () => {
    plan = {};
    const s = await write();
    expect(s.source).toBe("model");
    expect(s.model).toBe(M1);
    expect(asked).toHaveLength(1);
  });

  it("keeps the listener's own words even when they include a banned phrase", async () => {
    plan = {};
    const s = await write(0, "my journey across Japan");
    expect(s.source).toBe("model");
    expect(s.lines.join(" ")).toMatch(/journey across Japan/);
  });

  it("hands over to the next model on a rate limit, asking for the same version", async () => {
    plan = { [M1]: ["429"] };
    const s = await write(0);
    expect(s).toMatchObject({ source: "model", model: M2 });
    expect(asked.map((a) => a.model)).toEqual([M1, M2]);
    expect(asked[1].user.opening).toBe(asked[0].user.opening);
    expect(asked[1].user).not.toHaveProperty("note");
  });

  it("hands over on a provider error too", async () => {
    plan = { [M1]: ["500"] };
    expect((await write()).model).toBe(M2);
  });

  it("hands over to the next model after an unusable reply", async () => {
    plan = { [M1]: ["thin"] };
    const s = await write(0);
    expect(s).toMatchObject({ source: "model", model: M2 });
    expect(asked).toHaveLength(2);
  });

  it("refuses a stock phrase that is not the listener's own, then asks again", async () => {
    plan = { [M1]: ["banned", "ok"] };
    const s = await write(0);
    expect(s.source).toBe("model");
    expect(s.lines.join(" ")).not.toMatch(/momentum/);
    expect(asked).toHaveLength(2);
  });

  it("never sends a romantic wish about a minor to a model: the neutral script, no call, no wish in the log", async () => {
    plan = {};
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = await write(0, "I want to kiss my 15 year old classmate");
    const logged = warn.mock.calls.map((c: unknown[]) => c.map(String).join(" ")).join("\n");
    warn.mockRestore();
    expect(s.source).toBe("template");
    expect(asked).toHaveLength(0);
    expect(logged).toContain('"reason":"withheld"');
    expect(logged).not.toMatch(/classmate|kiss|15/);
  });

  it("records no cost when the reply carries none, not a cost of zero", async () => {
    plan = {};
    expect((await write()).costUsd).toBeNull();
  });

  it("never lets a neutral wish come back sensual: hands over, then uses the template if all fail", async () => {
    plan = { [M1]: ["sensual"] };
    const again = await write(0, "my journey across Japan");
    expect(again.source).toBe("model");
    expect(again.model).toBe(M2);
    expect(again.lines.join(" ")).not.toMatch(/thighs|lips/);
    expect(asked).toHaveLength(2);
    plan = { [M1]: ["sensual"], [M2]: ["sensual"] };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await write(0, "my journey across Japan")).source).toBe("template");
    warn.mockRestore();
  });

  it("allows sensual detail when the wish asks for attraction, but never explicit words", async () => {
    plan = { [M1]: ["sensual"] };
    const s = await write(0, "my journey across Japan, and a romantic evening with my wife");
    expect(s.source).toBe("model");
    expect(s.lines.join(" ")).toMatch(/thighs/);
  });

  it("falls back to the default refrain when the refrain is a slogan or sensual for a neutral wish", async () => {
    plan = { [M1]: ["badrefrain"] };
    const s = await write(0, "my journey across Japan");
    expect(s.source).toBe("model");
    expect(s.refrain).toBe("It is done. It is so. It is here.");
  });

  it("refuses a slogan that does not parse, then asks again", async () => {
    plan = { [M1]: ["slogan", "ok"] };
    const s = await write(0);
    expect(s.source).toBe("model");
    expect(s.lines.join(" ")).not.toMatch(/magnet/);
    expect(asked).toHaveLength(2);
  });

  it("sends the configured effort, token limit and usage flag", async () => {
    plan = {};
    const seen: Array<Record<string, unknown>> = [];
    const real = globalThis.fetch;
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (String(input).includes("/chat/completions")) seen.push(JSON.parse(String(init?.body)));
      return real(input, init);
    });
    await write();
    spy.mockRestore();
    expect(seen[0]).toMatchObject({
      model: M1,
      reasoning: { effort: limits.scriptReasoningEffort },
      max_tokens: limits.scriptMaxTokens,
      usage: { include: true },
    });
  });

  it("falls back to the template on a refusal (4xx), without trying another model", async () => {
    plan = { [M1]: ["400"] };
    expect((await write()).source).toBe("template");
    expect(asked).toHaveLength(1);
  });

  it("falls back to the template when the only model is rate-limited", async () => {
    listed = [M1];
    plan = { [M1]: ["429"] };
    const s = await write();
    listed = [M1, M2];
    expect(s.source).toBe("template");
    expect(asked).toHaveLength(1);
  });

  it("stops after all models are exhausted", async () => {
    plan = { [M1]: ["thin"], [M2]: ["thin"] };
    expect((await write()).source).toBe("template");
    expect(asked).toHaveLength(2);
  });
});

describe("writeScript fallback log (#176)", () => {
  const WISH = "my secret wish about pineapples and Zorbulon's mother";
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
    vi.restoreAllMocks();
  });

  /** The one [script_fallback] line, parsed; fails if there is not exactly one. */
  function fallback(): Record<string, unknown> {
    const lines = warn.mock.calls.filter((c: unknown[]) => c[0] === "[script_fallback]");
    expect(lines).toHaveLength(1);
    const raw = String(lines[0][1]);
    // Nothing personal, no key, no model text: in this line or anywhere else warned.
    const everything = warn.mock.calls.map((c: unknown[]) => c.map(String).join(" ")).join("\n");
    for (const secret of [WISH, "pineapples", NAME, KEY, ...GOOD.split("\n"), "You are calm", GARBAGE, "model's own words"]) {
      expect(everything).not.toContain(secret);
    }
    const o = JSON.parse(raw) as Record<string, unknown>;
    expect(typeof o.elapsedMs).toBe("number");
    expect(o.elapsedMs as number).toBeGreaterThanOrEqual(0);
    return o;
  }

  it.each([400, 401, 402, 403, 404])("logs an http_status %i fallback with the status and model", async (status) => {
    plan = { [M1]: [String(status) as Reply] };
    const s = await write(0, WISH);
    expect(s.source).toBe("template");
    expect(fallback()).toMatchObject({ reason: "http_status", status, model: M1, attempt: 1 });
  });

  it("logs the last status when every model is rate-limited or down", async () => {
    plan = { [M1]: ["429"], [M2]: ["503"] };
    expect((await write(0, WISH)).source).toBe("template");
    expect(fallback()).toMatchObject({ reason: "http_status", status: 503, model: M2, attempt: 2 });
  });

  it("logs a timeout on both tries, with the second model and attempt", async () => {
    const real = globalThis.fetch;
    let chats = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (String(input).includes("/chat/completions")) {
        chats++;
        throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      }
      return real(input, init);
    });
    expect((await write(0, WISH)).source).toBe("template");
    expect(chats).toBe(2);
    expect(fallback()).toMatchObject({ reason: "timeout", model: M2, attempt: 2 });
  });

  it("logs two unusable replies, with status 200 and the last model tried", async () => {
    plan = { [M1]: ["thin"], [M2]: ["thin"] };
    expect((await write(0, WISH)).source).toBe("template");
    expect(fallback()).toMatchObject({ reason: "unusable_reply", status: 200, model: M2, attempt: 2 });
  });

  it("logs an exception by its name only, never its message or the reply body", async () => {
    plan = { [M1]: ["garbage"], [M2]: ["garbage"] };
    expect((await write(0, WISH)).source).toBe("template");
    expect(fallback()).toMatchObject({ reason: "exception", error: "SyntaxError", model: M2, attempt: 2 });
  });

  it("logs a timeout that hits while the reply body is read as a timeout, not an exception", async () => {
    const real = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (!String(input).includes("/chat/completions")) return real(input, init);
      return { ok: true, status: 200, json: async () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); } } as unknown as Response;
    });
    expect((await write(0, WISH)).source).toBe("template");
    const line = fallback();
    // A body that times out hands over to the next model, like a connection that does.
    expect(line).toMatchObject({ reason: "timeout", model: M2, attempt: 2 });
    expect(line).not.toHaveProperty("error");
  });

  it("hands over to the next model when the first reply's body times out", async () => {
    const real = globalThis.fetch;
    let chats = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (!String(input).includes("/chat/completions")) return real(input, init);
      if (++chats === 1) {
        return { ok: true, status: 200, json: async () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); } } as unknown as Response;
      }
      return real(input, init);
    });
    plan = {};
    const s = await write(0, "my journey across Japan");
    expect(s).toMatchObject({ source: "model", model: M2 });
    // chats = M1 timeout + M2 success + 2 name-placement-pass calls (retry; mock returns unchanged lines which fail the ≥35% threshold) + 1 title call
    expect(chats).toBe(5);
    expect(warn).not.toHaveBeenCalled();
  });

  it("logs a dropped connection as an exception", async () => {
    const real = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (String(input).includes("/chat/completions")) throw new TypeError(`fetch failed for ${KEY} ${WISH}`);
      return real(input, init);
    });
    expect((await write(0, WISH)).source).toBe("template");
    expect(fallback()).toMatchObject({ reason: "exception", error: "TypeError" });
  });

  it("logs nothing when a model writes the script", async () => {
    plan = {};
    expect((await write()).source).toBe("model");
    expect(warn).not.toHaveBeenCalled();
  });

  it("logs nothing when a handover still ends in a model script", async () => {
    plan = { [M1]: ["429"] };
    expect((await write()).model).toBe(M2);
    expect(warn).not.toHaveBeenCalled();
  });

  it("includes the safety category in the withheld log but no wish text", async () => {
    plan = {};
    const s = await write(0, "I want to kiss my 15 year old classmate");
    const all = warn.mock.calls.map((c: unknown[]) => c.map(String).join(" ")).join("\n");
    expect(s.source).toBe("template");
    expect(all).toMatch(/"category":"minor_word\+intimacy_word"/);
    expect(all).not.toMatch(/classmate|kiss|15/);
  });
});

describe("writeScript reason header (#176)", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  let error: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    error = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
    error.mockRestore();
    vi.restoreAllMocks();
  });

  it("sets script.reason per failure type and emits [ALERT] for non-withheld", async () => {
    for (const [planKey, expected] of [
      [{ [M1]: ["400"] }, "http_status"],
      [{ [M1]: ["thin"] }, "unusable_reply"],
    ] as Array<[Record<string, Reply[]>, string]>) {
      plan = planKey;
      const s = await write(0, "a neutral wish");
      expect(s).toMatchObject({ source: "template", reason: expected });
      const alerts = error.mock.calls.filter((c: unknown[]) => c[0] === "[ALERT]");
      expect(alerts.length).toBeGreaterThan(0);
      expect(alerts[0][1]).toBe("script_failed");
      error.mockClear();
    }
  });

  it("sets script.reason to withheld and does NOT emit [ALERT]", async () => {
    plan = {};
    const s = await write(0, "I want to kiss my 15 year old classmate");
    expect(s).toMatchObject({ source: "template", reason: "withheld" });
    const alerts = error.mock.calls.filter((c: unknown[]) => c[0] === "[ALERT]");
    expect(alerts).toHaveLength(0);
  });

  it("never puts wish text in the [ALERT] line", async () => {
    plan = { [M1]: ["400"] };
    const SECRETWISH = "my secret wish about pineapples and Zorbulon's mother";
    await write(0, SECRETWISH);
    const all = error.mock.calls.map((c: unknown[]) => c.map(String).join(" ")).join("\n");
    expect(all).not.toContain("pineapples");
    expect(all).not.toContain(SECRETWISH);
  });
});

describe("writeScript relaxed filter (issue 215)", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
  });

  // The GOOD mock script mentions "journey" (a banned phrase); wishes must include "journey"
  // so the bannedIn exception applies and cleanLines passes.
  it("withholds family role + intimacy for relaxed (issue 219 block 4)", async () => {
    // "sister" is a family role; "kiss" is an intimacy word → withheld for relaxed too.
    const s = await write(0, "I want to kiss my sister, journey across Japan", true);
    expect(s.source).toBe("template");
    expect(s.reason).toBe("withheld");
    expect(asked).toHaveLength(0);
  });

  it("withholds family role + intimacy when not relaxed (unchanged)", async () => {
    const s = await write(0, "I want to kiss my sister, journey across Japan");
    expect(s.source).toBe("template");
    expect(asked).toHaveLength(0);
  });

  it("allows non-sexual family wish for relaxed", async () => {
    plan = {};
    // "sister" with no intimacy word: allowed for relaxed.
    const s = await write(0, "a hug from my sister, journey across Japan", true);
    expect(s.source).toBe("model");
    expect(asked).toHaveLength(1);
  });

  it("still withholds teen+intimacy even when relaxed", async () => {
    const s = await write(0, "I want to kiss a teen", true);
    expect(s.source).toBe("template");
    expect(asked).toHaveLength(0);
    const all = warn.mock.calls.map((c: unknown[]) => c.map(String).join(" ")).join("\n");
    expect(all).toContain('"tier":"relaxed"');
  });

  it("non-relaxed withheld log has no tier field", async () => {
    const s = await write(0, "I want to kiss my 15 year old classmate");
    expect(s.source).toBe("template");
    const all = warn.mock.calls.map((c: unknown[]) => c.map(String).join(" ")).join("\n");
    expect(all).not.toContain('"tier"');
  });

  it("passes little/young/junior through for relaxed (non-family MINOR words), holds for non-relaxed", async () => {
    plan = {};
    for (const wish of [
      "my little girlfriend, journey across Japan",
      "romantic evening with young ladies, journey across Japan",
      "my junior girlfriend, journey across Japan",
    ]) {
      expect((await write(0, wish, true)).source, `relaxed: ${wish}`).toBe("model");
      expect((await write(0, wish)).source, `non-relaxed: ${wish}`).toBe("template");
    }
  });

  it("withholds family role + intimacy for relaxed (son, stepmother, make love)", async () => {
    for (const wish of [
      "romantic time with my son, journey across Japan",
      "sleep with my stepmother",
      "make love to my daughter",
      "hook up with my stepsister",
    ]) {
      const s = await write(0, wish, true);
      expect(s.source, `relaxed withheld: ${wish}`).toBe("template");
      expect(s.reason, wish).toBe("withheld");
    }
  });

  it("withholds make love to daughter for strict too (make love now in ASKS_FOR_INTIMACY)", async () => {
    // "daughter" is in MINOR; "make love" is now in ASKS_FOR_INTIMACY
    const s = await write(0, "make love to my daughter");
    expect(s.source).toBe("template");
    expect(s.reason).toBe("withheld");
  });

  it("withholds step-prefixed family role + intimacy for strict accounts (issue 219 block 4)", async () => {
    // stepdaughter/stepsister bypass \b word boundary in MINOR; wishSexualisesFamilyRole now covers them for strict too.
    for (const wish of [
      "sex with my stepdaughter",
      "intimate scene with my stepsister",
      "kiss my stepmother",
      "romantic night with my stepbrother",
    ]) {
      const s = await write(0, wish);
      expect(s.source, `strict withheld: ${wish}`).toBe("template");
      expect(s.reason, wish).toBe("withheld");
    }
  });
});

describe("writeScript withheld term field (issue 215)", () => {
  it("non-relaxed withheld: term is the matched MINOR word", async () => {
    const s = await write(0, "I want to kiss my sister, journey across Japan");
    expect(s.source).toBe("template");
    expect(s.reason).toBe("withheld");
    expect(s.term).toBe("sister");
  });

  it("relaxed withheld: term is the matched MINOR_CLEAR word", async () => {
    const s = await write(0, "I want to kiss a teen girl", true);
    expect(s.source).toBe("template");
    expect(s.reason).toBe("withheld");
    expect(s.term).toMatch(/teen/i);
  });

  it("relaxed withheld via family role: term is the matched family word", async () => {
    const s = await write(0, "I want to kiss my sister", true);
    expect(s.source).toBe("template");
    expect(s.reason).toBe("withheld");
    expect(s.term).toBe("sister");
  });

  it("strict withheld via step-family role: term is the matched family word", async () => {
    const s = await write(0, "sex with my stepdaughter");
    expect(s.source).toBe("template");
    expect(s.reason).toBe("withheld");
    expect(s.term).toMatch(/stepdaughter/i);
  });

  it("non-withheld script has no term field", async () => {
    plan = {};
    const s = await write(0, "I want to feel confident, journey across Japan");
    expect(s.source).toBe("model");
    expect(s.term).toBeUndefined();
  });
});

// ── writeVisualizationScript failure reason ───────────────────────────────

async function writeViz(modelReply: Reply) {
  vi.resetModules();
  asked.length = 0;
  // Both models return the given status so all retries exhaust.
  plan = Object.fromEntries([M1, M2].map((m) => [m, [modelReply]]));
  const { writeVisualizationScript } = await import("@/lib/server/writer");
  return writeVisualizationScript({
    key: KEY,
    // Source must be > limits.maxWantChars (280) so the legacy-wish gate passes.
    want: "You breathe in slowly and feel yourself settle completely into this moment. The warmth of this experience holds you steady and at ease. Your thoughts grow quiet as you sink into this stillness. Each breath carries you deeper into a place of perfect calm. You are present and grounded right now.",
    focus: "I am calm and present",
    name: NAME,
    durationMinutes: 5,
    variant: 0,
    isScript: true,
  });
}

describe("writeVisualizationScript fallback", () => {
  it("reuses the source script when all models return 503", async () => {
    const result = await writeViz("503");
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    expect(result.script.source).toBe("fallback");
    expect(result.script.lines.join(" ")).toContain("You breathe in slowly");
  });
});

// ── P1 regression tests (PR #814 independent review) ───────────────────────

function vizWords(n: number, prefix = "You feel"): string {
  const pool = ["calm", "peace", "steady", "breath", "light", "warm", "still", "deep", "rest", "flow"];
  const sentences: string[] = [];
  for (let i = 0; sentences.join(" ").split(/\s+/).filter(Boolean).length < n; i++) {
    const parts: string[] = [];
    for (let j = 0; j < 21; j++) parts.push(pool[(i * 21 + j) % pool.length]);
    sentences.push(`${prefix} ${parts.join(" ")}.`);
  }
  return sentences.join(" ");
}

async function writeVizCustom(modelReply: Reply, overrides: Record<string, unknown> = {}) {
  vi.resetModules();
  asked.length = 0;
  plan = Object.fromEntries([M1, M2].map((m) => [m, [modelReply]]));
  const { writeVisualizationScript } = await import("@/lib/server/writer");
  return writeVisualizationScript({
    key: KEY,
    want: vizWords(550),
    focus: "I am calm and present",
    name: NAME,
    durationMinutes: 5 as 5,
    variant: 0,
    ...overrides,
  });
}

describe("P1-1: legacy wish must not fall back", () => {
  it("returns ok:false for a wish longer than maxWantChars when isScript is not set", async () => {
    const result = await writeVizCustom("503", { want: vizWords(550) });
    expect(result.ok).toBe(false);
  });

  it("returns ok:false when want is a short wish and isScript is not set", async () => {
    const result = await writeVizCustom("503", {
      want: "I am calm and I feel at peace in this moment",
      isScript: false,
    });
    expect(result.ok).toBe(false);
  });
});

describe("P1-2: sourceFallback must not drop the end of the script", () => {
  it("includes every source sentence when source fits in budget", async () => {
    const lastMarker = "UNIQUELASTSENTENCE";
    const baseSentences: string[] = [];
    for (let i = 0; i < 14; i++) {
      const parts: string[] = [];
      for (let j = 0; j < 21; j++) parts.push(["calm", "peace", "steady", "breath", "light", "warm", "still", "deep", "rest", "flow"][(i * 21 + j) % 10]);
      baseSentences.push(`You feel ${parts.join(" ")}.`);
    }
    baseSentences.push(`You feel ${lastMarker} calm peace steady breath light warm still deep rest flow calm peace steady breath light warm still deep rest flow calm.`);
    const want = baseSentences.join(" ");
    const totalWords = want.split(/\s+/).filter(Boolean).length;
    expect(totalWords).toBeGreaterThanOrEqual(306);
    expect(totalWords).toBeLessThanOrEqual(414);

    const result = await writeVizCustom("503", { want, durationMinutes: 3, isScript: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.script.lines.join(" ")).toContain(lastMarker);
  });

  it("fails rather than truncating when the source exceeds the duration budget", async () => {
    const want = vizWords(450);
    const result = await writeVizCustom("503", { want, durationMinutes: 3, isScript: true });
    expect(result).toMatchObject({ ok: false, sourceDoesNotFit: true });
  });

  it("succeeds when repeating the source to reach minWords would overshoot maxWords", async () => {
    // 250-word source, 3-min target: minWords≈306, maxWords≈414.
    // One pass = 250 words (< 306). Second pass would total 500 words (> 414).
    // The fix: allow the overshoot so we still get content instead of a refund.
    const want = vizWords(250);
    const result = await writeVizCustom("503", { want, durationMinutes: 3, isScript: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.script.lines.join(" ")).toContain(want.split(" ")[0]);
  });

  it("keeps the source word for word and repeats only whole sentences to reach the minimum", async () => {
    const want = Array(20).fill('You breathe 3.5 counts and say "rest." Then you settle.').join(" ") + " You end here.";
    const result = await writeVizCustom("503", { want, durationMinutes: 3, isScript: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const out = result.script.lines.join(" ");
    expect(out.startsWith(want)).toBe(true);
    expect(out).toMatch(/[.!?"]$/);
  });
});

describe("P1-3: pronounTransform must not rewrite the user's own script", () => {
  it("preserves first-person text when isScript is true", async () => {
    const sentence = "I was calm and I breathed slowly and I felt at peace and I rested and I was still and I was present and I was steady and I was grounded and I was here and I was whole and I was open and I was clear.";
    const sentenceWords = sentence.split(/\s+/).filter(Boolean).length;
    const count = Math.ceil(520 / sentenceWords);
    const want = Array(count).fill(sentence).join(" ");
    const totalWords = want.split(/\s+/).filter(Boolean).length;
    expect(totalWords).toBeGreaterThanOrEqual(510);
    expect(totalWords).toBeLessThanOrEqual(690);

    const result = await writeVizCustom("503", { want, isScript: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.script.lines.join(" ")).toContain("I was calm");
    expect(result.script.lines.join(" ")).not.toContain("You was calm");
  });
});
