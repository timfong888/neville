// Unit tests for lib/server/silk.ts (issue #717).
// These tests FAIL on main because lib/server/silk.ts does not exist there,
// and PASS on this branch once the file is created.
import { createServer, type Server } from "node:http";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// All imports are dynamic so the SILK_BASE_URL and SILK_API_KEY env vars can be
// set before the module is first loaded.

// ── silkEnabled ───────────────────────────────────────────────────────────────

describe("silkEnabled() — false by default", () => {
  it("returns false when silkEnabled is absent or false in config/limits.json", async () => {
    const { silkEnabled } = await import("@/lib/server/silk");
    expect(silkEnabled()).toBe(false);
  });
});

// ── silkApiKey ────────────────────────────────────────────────────────────────

describe("silkApiKey()", () => {
  afterEach(() => { delete process.env.SILK_API_KEY; });

  it("returns undefined when SILK_API_KEY is not set", async () => {
    delete process.env.SILK_API_KEY;
    const { silkApiKey } = await import("@/lib/server/silk");
    expect(silkApiKey()).toBeUndefined();
  });

  it("returns undefined when SILK_API_KEY is blank", async () => {
    process.env.SILK_API_KEY = "   ";
    const { silkApiKey } = await import("@/lib/server/silk");
    expect(silkApiKey()).toBeUndefined();
  });

  it("returns the trimmed key when SILK_API_KEY is set", async () => {
    process.env.SILK_API_KEY = " sk-silk-test ";
    const { silkApiKey } = await import("@/lib/server/silk");
    expect(silkApiKey()).toBe("sk-silk-test");
  });
});

// ── silkCost ──────────────────────────────────────────────────────────────────

describe("silkCost() — $0.24 in / $0.90 out per 1M tokens", () => {
  it("computes cost from prompt and completion tokens", async () => {
    const { silkCost } = await import("@/lib/server/silk");
    expect(silkCost(1_000_000, 0)).toBeCloseTo(0.24);
    expect(silkCost(0, 1_000_000)).toBeCloseTo(0.90);
    expect(silkCost(1_000, 500)).toBeCloseTo((1_000 * 0.24 + 500 * 0.90) / 1_000_000);
    expect(silkCost(0, 0)).toBe(0);
  });
});

// ── callSilk — HTTP tests ─────────────────────────────────────────────────────

describe("callSilk()", () => {
  let server: Server;
  let respond: { status: number; body: unknown };
  let lastRequest: { body: unknown; headers: Record<string, string | string[] | undefined> } | null;

  beforeAll(async () => {
    server = createServer((req, res) => {
      let raw = "";
      req.on("data", (d: Buffer) => { raw += d.toString(); });
      req.on("end", () => {
        lastRequest = {
          body: JSON.parse(raw || "{}"),
          headers: req.headers as Record<string, string | string[] | undefined>,
        };
        res.statusCode = respond.status;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(respond.body));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    process.env.SILK_BASE_URL = `http://127.0.0.1:${addr.port}`;
    process.env.SILK_API_KEY = "sk-test-silk-key";
  });

  afterAll(() => {
    server.close();
    delete process.env.SILK_BASE_URL;
    delete process.env.SILK_API_KEY;
  });

  beforeEach(() => {
    lastRequest = null;
    respond = {
      status: 200,
      body: {
        choices: [{ message: { content: "You are strong.\n\nRefrain: You are strong." } }],
        usage: { prompt_tokens: 100, completion_tokens: 50 },
      },
    };
  });

  afterEach(() => { process.env.SILK_API_KEY = "sk-test-silk-key"; });

  it("returns {ok:false, reason:'no_key'} when SILK_API_KEY is unset", async () => {
    delete process.env.SILK_API_KEY;
    const { callSilk } = await import("@/lib/server/silk");
    const r = await callSilk({ messages: [{ role: "user", content: "test" }], maxTokens: 100, timeoutMs: 5_000 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("no_key");
  });

  it("returns {ok:true} with text and cost on a 200 response", async () => {
    const { callSilk } = await import("@/lib/server/silk");
    const r = await callSilk({ messages: [{ role: "user", content: "test" }], maxTokens: 100, timeoutMs: 5_000 });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.text).toContain("You are strong");
      expect(r.costUsd).toBeGreaterThan(0);
    }
  });

  it("returns {ok:false, reason:'http_status', status:503} on a 503 response", async () => {
    respond = { status: 503, body: { error: "Service Unavailable" } };
    const { callSilk } = await import("@/lib/server/silk");
    const r = await callSilk({ messages: [{ role: "user", content: "test" }], maxTokens: 100, timeoutMs: 5_000 });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("http_status");
      expect(r.status).toBe(503);
    }
  });

  it("sends SILK_MODEL in the request body", async () => {
    const { callSilk, SILK_MODEL } = await import("@/lib/server/silk");
    await callSilk({ messages: [{ role: "user", content: "test" }], maxTokens: 100, timeoutMs: 5_000 });
    expect((lastRequest?.body as { model?: string })?.model).toBe(SILK_MODEL);
  });

  it("sends reasoning_effort 'low'", async () => {
    const { callSilk } = await import("@/lib/server/silk");
    await callSilk({ messages: [{ role: "user", content: "test" }], maxTokens: 100, timeoutMs: 5_000 });
    expect((lastRequest?.body as { reasoning_effort?: string })?.reasoning_effort).toBe("low");
  });

  it("sends Bearer authorization; never includes the key in log output", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { callSilk } = await import("@/lib/server/silk");

    await callSilk({ messages: [{ role: "user", content: "test" }], maxTokens: 100, timeoutMs: 5_000 });

    const logged = [...infoSpy.mock.calls, ...warnSpy.mock.calls].flatMap((a) => a).map(String);
    expect(logged.every((l) => !l.includes("sk-test-silk-key"))).toBe(true);
    expect(lastRequest?.headers["authorization"]).toBe("Bearer sk-test-silk-key");

    infoSpy.mockRestore();
    warnSpy.mockRestore();
  });
});
