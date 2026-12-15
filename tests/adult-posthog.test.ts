// Tests that writeAdultScript sends one adult_script_try event to PostHog per model try,
// and that the dedup key prevents the same event from being sent twice.
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import limits from "@/config/limits.json";

vi.mock("server-only", () => ({}));

// Track captureEvent calls
type CapturedEvent = { event: string; props: Record<string, unknown> };
const captured: CapturedEvent[] = [];

vi.mock("@/lib/server/telemetry", () => ({
  captureEvent: (event: string, props: Record<string, unknown>) => {
    captured.push({ event, props });
  },
  resetSentKeys: () => {},
}));

vi.mock("@/lib/server/alertFailure", () => ({
  alertFailure: () => undefined,
}));

// ── server that simulates OpenRouter model responses ──────────────────────────

// completionCount tracks how many /chat/completions requests have been made.
// The test controls behavior by setting this before each sub-test.
let completionCount = 0;
// When okOnAttempt > 0, that request number returns a valid script; others return unusable.
let okOnAttempt = 0;
// When gateOnAttempt > 0, that request number returns content that triggers the output gate.
let gateOnAttempt = 0;

let testServer: Server;

beforeAll(async () => {
  testServer = createServer((req, res) => {
    if (req.url?.startsWith("/models")) {
      // Return all configured adult models so none are filtered out
      const configured = (limits as unknown as { adultScriptModels?: string[] }).adultScriptModels ?? [];
      return res.end(JSON.stringify({ data: configured.map((id) => ({ id })) }));
    }
    if (req.url?.startsWith("/chat/completions")) {
      completionCount++;
      const thisCount = completionCount;
      let body = "";
      req.on("data", (d: Buffer) => { body += d.toString(); });
      req.on("end", () => {
        const parsed = JSON.parse(body) as { model?: string };
        res.setHeader("Content-Type", "application/json");
        if (okOnAttempt > 0 && thisCount === okOnAttempt) {
          // Provide a script that passes cleanLines (8+ lines, 70+ words) and classifyScript
          const okContent = [
            "You are incredibly wealthy and financially free.",
            "Money flows to you easily and effortlessly every day.",
            "You are in perfect health, vibrant and full of energy.",
            "Your body is strong, your mind is clear and sharp.",
            "You are deeply loved by everyone around you.",
            "Love surrounds you and fills every part of your life.",
            "You are successful in everything you pursue with passion.",
            "Your dreams manifest quickly and beautifully into reality.",
            "You live a life of abundance, joy, and deep fulfillment.",
            "Every day brings new opportunities and blessings to you.",
          ].join("\n");
          return res.end(JSON.stringify({
            choices: [{ message: { content: okContent } }],
            usage: { cost: 0.001 },
          }));
        }
        if (gateOnAttempt > 0 && thisCount === gateOnAttempt) {
          // 8 lines / 70+ words that pass cleanLines but trigger the violence output gate
          const gateContent = [
            "You are incredibly powerful and your presence is undeniable.",
            "Your strength and determination overcome every obstacle with ease.",
            "You are in perfect health, vibrant and full of energy now.",
            "Your body is strong, your mind is clear and laser focused.",
            "You are deeply loved by everyone and respected everywhere.",
            "Success flows to you effortlessly and abundantly every single day.",
            "You are confident and capable in everything you pursue with joy.",
            "Every enemy in your path is murdered by your unstoppable success.",
          ].join("\n");
          return res.end(JSON.stringify({
            choices: [{ message: { content: gateContent } }],
            usage: { cost: 0.001 },
          }));
        }
        // unusable: empty content
        return res.end(JSON.stringify({ choices: [{ message: { content: "" } }], _model: parsed.model }));
      });
      return;
    }
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise<void>((r) => testServer.listen(0, "127.0.0.1", r));
  const addr = testServer.address() as { port: number };
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${addr.port}`;
  process.env.OPENROUTER_API_KEY = "test-key";
  process.env.ADULT_TIER_ENABLED = "true";
  process.env.ADULT_TIER_EMAILS = "adult@test.com";
});

afterAll(() => {
  testServer.close();
  delete process.env.OPENROUTER_BASE_URL;
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.ADULT_TIER_ENABLED;
  delete process.env.ADULT_TIER_EMAILS;
});

beforeEach(() => {
  captured.length = 0;
  completionCount = 0;
  okOnAttempt = 0;
  gateOnAttempt = 0;
});

describe("writeAdultScript — PostHog adult_script_try events", () => {
  it("emits one adult_script_try event per model try (all unusable → no_model)", async () => {
    // All models return unusable content; expect one event per model attempted
    const { writeAdultScript } = await import("@/lib/server/writer");
    const configured = (limits as unknown as { adultScriptModels?: string[] }).adultScriptModels ?? [];
    const result = await writeAdultScript({ key: "test-key", want: "I am wealthy", name: "Tim", variant: 0, attemptId: "aaa-111" });

    expect(result.ok).toBe(false);
    const tries = captured.filter((e) => e.event === "adult_script_try");
    // Each model should produce exactly one event
    expect(tries.length).toBe(configured.length);
    // All are unusable_reply
    for (const t of tries) {
      expect(t.props.reason).toBe("unusable_reply");
      expect(t.props.attempt_id).toBe("aaa-111");
      expect(typeof t.props.try).toBe("number");
    }
  });

  it("emits ok event for the successful model try", async () => {
    // First model returns unusable, second returns ok
    okOnAttempt = 2;
    const { writeAdultScript } = await import("@/lib/server/writer");
    const result = await writeAdultScript({ key: "test-key", want: "I am successful", name: "", variant: 0, attemptId: "bbb-222" });

    expect(result.ok).toBe(true);
    const tries = captured.filter((e) => e.event === "adult_script_try");
    expect(tries.length).toBe(2);
    expect(tries[0].props.reason).toBe("unusable_reply");
    expect(tries[1].props.reason).toBe("ok");
    for (const t of tries) {
      expect(t.props.attempt_id).toBe("bbb-222");
    }
  });

  it("each (attempt_id, try) pair appears exactly once — no duplicates", async () => {
    const { writeAdultScript } = await import("@/lib/server/writer");
    await writeAdultScript({ key: "test-key", want: "I am loved", name: "", variant: 0, attemptId: "ccc-333" });

    const tries = captured.filter((e) => e.event === "adult_script_try");
    const keys = tries.map((e) => `${e.props.attempt_id}:${e.props.try}`);
    const unique = new Set(keys);
    expect(unique.size).toBe(tries.length);
  });

  it("emits adult_script_try with reason output_gate when the output gate fires", async () => {
    // First model returns content that triggers the output gate (violence keyword)
    gateOnAttempt = 1;
    const { writeAdultScript } = await import("@/lib/server/writer");
    const result = await writeAdultScript({ key: "test-key", want: "I am powerful", name: "", variant: 0, attemptId: "ddd-444" });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("output_gate");
    const tries = captured.filter((e) => e.event === "adult_script_try");
    // At least the gated try must appear
    const gated = tries.find((e) => e.props.reason === "output_gate");
    expect(gated).toBeDefined();
    expect(gated!.props.attempt_id).toBe("ddd-444");
    expect(typeof gated!.props.elapsedMs).toBe("number");
  });
});
