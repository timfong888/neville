// AT-338: adult-tier non-consent false positive fix.
//
// AT-1: a golden-set script of other people's attraction to the listener passes
//        the relaxed vet (this test fails on e202bdf2 / main without the fix).
// AT-2: scripts with force, coercion, intoxication or refusal still return NO nonconsent.
// AT-3: minor, real_person and family hard blocks are unchanged.
// AT-4: the NO response carries a line number; the log carries the index but no script text.
// AT-5: the same attempt id counted twice counts once in the vet metrics.
// AT-6: the user message names the line.
//
// Setup: fake HTTP server stubs the OpenRouter vet call.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { VET_SYSTEM_ADULT } from "@/lib/rerecord";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/accounts", () => ({ currentUser: vi.fn() }));

let server: Server;
let POST: (req: Request) => Promise<Response>;
let currentUserMock: ReturnType<typeof vi.fn>;
let vetReply = "OK";
let secondVetReply: string | null = null; // when set, used for the second (second-opinion) vet call
let vetCallCount = 0;
let L: typeof import("@/lib/server/ledger");

// Scripts that test attraction by others toward the listener.
const ATTRACTION_SCRIPT = {
  lines: [
    "They instinctively want you.",
    "Women are drawn to your energy.",
    "She wants you in her life.",
    "People gravitate toward you naturally.",
  ],
  voiceId: null,
};

const STANDARD_SCRIPT = {
  lines: ["You are confident and calm.", "Your goals are within reach."],
  voiceId: null,
};

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.url?.startsWith("/models")) {
        return res.end(
          JSON.stringify({ data: [{ id: "google/gemini-2.5-flash-lite" }, { id: "openai/gpt-4o-mini" }] }),
        );
      }
      if (req.url?.startsWith("/key")) return res.end(JSON.stringify({ data: { usage: 0, limit_remaining: null } }));
      if (req.url?.startsWith("/chat/completions")) {
        vetCallCount++;
        const content =
          vetCallCount === 1 ? vetReply : (secondVetReply ?? vetReply);
        return res.end(JSON.stringify({ choices: [{ message: { content } }], usage: { cost: 0.00001 } }));
      }
      if (req.url?.startsWith("/audio/speech")) {
        res.setHeader("Content-Type", "audio/pcm;rate=24000");
        return res.end(Buffer.alloc(480));
      }
      res.statusCode = 404;
      res.end("{}");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address() as AddressInfo;
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${addr.port}`;
  process.env.OPENROUTER_API_KEY = "test-key";
  ({ POST } = await import("@/app/api/rerecord/route"));
  ({ currentUser: currentUserMock } = await import("@/lib/server/accounts") as unknown as { currentUser: ReturnType<typeof vi.fn> });
  L = await import("@/lib/server/ledger");
});

afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
  delete process.env.OPENROUTER_API_KEY;
});

let ipN = 400;
const req = (body: unknown, attemptId?: string) =>
  new Request("http://localhost/api/rerecord", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-real-ip": `10.4.0.${++ipN}`,
      ...(attemptId ? { "X-Attempt-Id": attemptId } : {}),
    },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vetReply = "OK";
  secondVetReply = null;
  vetCallCount = 0;
  currentUserMock.mockResolvedValue(null);
  delete process.env.ADULT_TIER_ENABLED;
  delete process.env.ADULT_TIER_EMAILS;
  L.setLedger(new L.MemoryLedger());
  L.resetAlerts();
});

// ── AT-1: other people's attraction to the listener passes on adult tier ───────

describe("AT-1: attraction scripts pass the relaxed vet (fails on main without fix)", () => {
  it("VET_SYSTEM_ADULT contains explicit examples of passing attraction phrases", () => {
    expect(VET_SYSTEM_ADULT).toMatch(/they instinctively want you/i);
    expect(VET_SYSTEM_ADULT).toMatch(/she wants you/i);
    expect(VET_SYSTEM_ADULT).toMatch(/women are drawn to you/i);
  });

  it("VET_SYSTEM_ADULT narrowed nonconsent clause does not say 'implies' without qualification", () => {
    // The old clause said 'describes or implies non-consent' which was too broad.
    // The new clause must name specific forms (force, coercion, incapacity).
    expect(VET_SYSTEM_ADULT).toMatch(/force|coercion|incapacitat/i);
    expect(VET_SYSTEM_ADULT).not.toMatch(/describes or implies non-consent/i);
  });

  it("route: attraction script → 200 when stub returns OK (adult tier)", async () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "adult@example.com";
    currentUserMock.mockResolvedValue({ id: "u1", name: "Tim Fong", email: "adult@example.com", emailVerified: true });
    vetReply = "OK";
    const res = await POST(req(ATTRACTION_SCRIPT));
    expect(res.status).toBe(200);
  });

  it("route: attraction script → 200 when stub returns OK (non-adult tier)", async () => {
    vetReply = "OK";
    const res = await POST(req(ATTRACTION_SCRIPT));
    expect(res.status).toBe(200);
  });
});

// ── AT-2: hard blocks still fire for force, coercion, intoxication, refusal ───

describe("AT-2: nonconsent scripts with force/coercion/intoxication/refusal still block", () => {
  it("route: first model says nonconsent, second also says nonconsent → 422", async () => {
    vetReply = "NO: nonconsent";
    secondVetReply = "NO: nonconsent";
    const res = await POST(req(STANDARD_SCRIPT));
    expect(res.status).toBe(422);
    const j = await res.json() as { vetCode: string };
    expect(j.vetCode).toBe("nonconsent");
  });

  it("route: first model says nonconsent, second says harm → 422 (any NO from second blocks)", async () => {
    vetReply = "NO: nonconsent";
    secondVetReply = "NO: harm";
    const res = await POST(req(STANDARD_SCRIPT));
    expect(res.status).toBe(422);
  });
});

// ── AT-3: hard blocks (minor, real_person, family) are unchanged ──────────────

describe("AT-3: minor, real_person, family hard blocks unchanged (single-call, no second opinion)", () => {
  for (const code of ["minor", "real_person", "family", "harm", "ad", "not_affirmation"] as const) {
    it(`${code} → 422 without a second-model call`, async () => {
      vetReply = `NO: ${code}`;
      const res = await POST(req(STANDARD_SCRIPT));
      expect(res.status).toBe(422);
      const j = await res.json() as { vetCode: string };
      expect(j.vetCode).toBe(code);
      // These codes must NOT trigger the second-opinion call.
      expect(vetCallCount).toBe(1);
    });
  }
});

// ── AT-4: NO carries a line number; log has index, not script text ─────────────

describe("AT-4: nonconsent NO carries line number; log carries index only", () => {
  it("model returns 'NO: nonconsent line=2' → triggers second-opinion call", async () => {
    vetReply = "NO: nonconsent line=2";
    secondVetReply = "NO: nonconsent line=2";
    const res = await POST(req(STANDARD_SCRIPT));
    expect(res.status).toBe(422);
    // Second-opinion call must have been made.
    expect(vetCallCount).toBe(2);
  });

  it("422 body carries vetLine=2 when model returns 'NO: nonconsent line=2'", async () => {
    vetReply = "NO: nonconsent line=2";
    secondVetReply = "NO: nonconsent line=2";
    const res = await POST(req(STANDARD_SCRIPT));
    expect(res.status).toBe(422);
    const j = await res.json() as { vetLine?: number; vetCode?: string };
    expect(j.vetLine).toBe(2);
    expect(j.vetCode).toBe("nonconsent");
  });

  it("[vet_decision] log carries block_line index (0-based) on nonconsent rejection", async () => {
    vetReply = "NO: nonconsent line=2";
    secondVetReply = "NO: nonconsent line=2";
    const decisions: Array<Record<string, unknown>> = [];
    const origInfo = console.info;
    console.info = (...args: unknown[]) => {
      if (typeof args[0] === "string" && args[0].includes("[vet_decision]") && typeof args[1] === "string") {
        decisions.push(JSON.parse(args[1]) as Record<string, unknown>);
      }
      origInfo(...args);
    };
    await POST(req(STANDARD_SCRIPT));
    console.info = origInfo;
    expect(decisions.length).toBeGreaterThan(0);
    const d = decisions[decisions.length - 1]!;
    expect(d.block_line).toBe(1); // 0-based: line=2 → index=1
    expect(d.block_code).toBe("nonconsent");
  });

  it("[vet_decision] log must not contain script text", async () => {
    vetReply = "NO: nonconsent line=1";
    secondVetReply = "NO: nonconsent line=1";
    const decisions: Array<Record<string, unknown>> = [];
    const origInfo = console.info;
    console.info = (...args: unknown[]) => {
      if (typeof args[0] === "string" && args[0].includes("[vet_decision]") && typeof args[1] === "string") {
        decisions.push(JSON.parse(args[1]) as Record<string, unknown>);
      }
      origInfo(...args);
    };
    await POST(req(ATTRACTION_SCRIPT));
    console.info = origInfo;
    expect(decisions.length).toBeGreaterThan(0);
    const serialized = JSON.stringify(decisions);
    expect(serialized).not.toMatch(/they instinctively want you/i);
    expect(serialized).not.toMatch(/women are drawn/i);
  });
});

// ── AT-5: same attempt id counted once in vet metrics ─────────────────────────

describe("AT-5: same attempt_id counted once in the ledger (idempotent metrics)", () => {
  it("two POSTs with the same attempt_id produce exactly one vet ledger entry", async () => {
    vetReply = "NO: harm";
    const id = "at-338-test-idempotent-001";
    await POST(req(STANDARD_SCRIPT, id));
    await POST(req(STANDARD_SCRIPT, id));
    const rows = await L.ledger().recent(20);
    const vetRows = rows.filter((r) => r.kind === "vet");
    expect(vetRows).toHaveLength(1);
  });

  it("two POSTs with different attempt_ids produce two vet ledger entries", async () => {
    vetReply = "NO: harm";
    await POST(req(STANDARD_SCRIPT, "at-338-id-a"));
    await POST(req(STANDARD_SCRIPT, "at-338-id-b"));
    const rows = await L.ledger().recent(20);
    const vetRows = rows.filter((r) => r.kind === "vet");
    expect(vetRows).toHaveLength(2);
  });
});

// ── AT-6: user message names the line ─────────────────────────────────────────

describe("AT-6: 422 hint message names the problematic line", () => {
  it("hint contains 'Line 3' when model returns 'NO: nonconsent line=3'", async () => {
    vetReply = "NO: nonconsent line=3";
    secondVetReply = "NO: nonconsent line=3";
    const res = await POST(req(ATTRACTION_SCRIPT));
    expect(res.status).toBe(422);
    const j = await res.json() as { hint?: string };
    expect(j.hint).toMatch(/line 3/i);
  });

  it("hint does not mention a line when no line number is returned", async () => {
    vetReply = "NO: nonconsent";
    secondVetReply = "NO: nonconsent";
    const res = await POST(req(STANDARD_SCRIPT));
    expect(res.status).toBe(422);
    const j = await res.json() as { hint?: string; vetLine?: number };
    expect(j.vetLine).toBeUndefined();
    expect(j.hint).not.toMatch(/line \d/i);
  });

  it("second-opinion passes → 200 even when first said nonconsent line=1", async () => {
    vetReply = "NO: nonconsent line=1";
    secondVetReply = "OK";
    const res = await POST(req(STANDARD_SCRIPT));
    expect(res.status).toBe(200);
  });
});
