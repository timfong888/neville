// Runs POST /api/rerecord against a stand-in for OpenRouter on localhost.
// No real key, no network.
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import limits from "@/config/limits.json";
import type { Charged } from "@/lib/server/paywall";
import { testSlotAccounting } from "./helpers/slot-accounting";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/alertFailure", { spy: true });
vi.mock("@/lib/server/telemetry", { spy: true });

/** When set, the voice budget is gone: the route takes its timeout exit before the voice call. */
let budgetNull = false;
let chargeOverride: Charged | undefined;
let chargeCalls = 0;
vi.mock("@/lib/server/paywall", async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import("@/lib/server/paywall");
  return {
    ...actual,
    charge: async (...args: Parameters<typeof actual.charge>) => { chargeCalls++; return chargeOverride ?? actual.charge(...args); },
    voiceBudget: (state: Parameters<typeof actual.voiceBudget>[0], ms: number) => (budgetNull ? null : actual.voiceBudget(state, ms)),
  };
});

const { session } = vi.hoisted(() => ({ session: { value: null as { id: string; email: string } | null } }));
vi.mock("@/lib/server/accounts", () => ({ currentUser: async () => session.value }));

type Call = { path: string; body: unknown };
let calls: Call[] = [];
let usage = 0;
let speechFails = false;
let speechRefuses = false;
let speechUnpaid = false;
/** When set, only speech requests whose `voice` matches this string return 500. */
let speechFailsForVoice = "";
let server: Server;
let POST: (req: Request) => Promise<Response>;
let L: typeof import("@/lib/server/ledger");
let alertFailure: typeof import("@/lib/server/alertFailure").alertFailure;
let captureEvent: typeof import("@/lib/server/telemetry").captureEvent;
let webhookHits: unknown[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const path = req.url ?? "";
      if (path.startsWith("/hook")) {
        webhookHits.push(JSON.parse(raw));
        return res.end("{}");
      }
      calls.push({ path, body: raw ? JSON.parse(raw) : null });
      res.setHeader("Content-Type", "application/json");
      if (path.startsWith("/key")) return res.end(JSON.stringify({ data: { usage, limit_remaining: null } }));
      if (path.startsWith("/models")) return res.end(JSON.stringify({ data: [{ id: "google/gemini-2.5-flash-lite" }] }));
      const speechBody = path.startsWith("/audio/speech") && raw ? JSON.parse(raw) as { voice?: string } : null;
      if (path.startsWith("/audio/speech") && speechRefuses) {
        res.statusCode = 451;
        return res.end(JSON.stringify({ error: { message: "Content policy" } }));
      }
      if (path.startsWith("/audio/speech") && speechUnpaid) {
        res.statusCode = 402;
        return res.end(JSON.stringify({ error: { message: "Insufficient credits" } }));
      }
      const thisVoiceFails = speechFails || (speechFailsForVoice !== "" && speechBody?.voice === speechFailsForVoice);
      if (path.startsWith("/audio/speech") && thisVoiceFails) {
        res.statusCode = 500;
        return res.end("{}");
      }
      if (path.startsWith("/audio/speech")) {
        res.setHeader("Content-Type", "audio/pcm;rate=24000");
        return res.end(Buffer.alloc(480));
      }
      res.statusCode = 404;
      res.end("{}");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no port");
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${addr.port}`;
  process.env.OPENROUTER_API_KEY = "test-key";
  process.env.ALERT_WEBHOOK_URL = `http://127.0.0.1:${addr.port}/hook`;
  process.env.VERCEL_GIT_COMMIT_SHA = "0123abcd0123abcd0123abcd0123abcd0123abcd";
  // Load the server modules after setting the per-test-server URL and build ID.
  ({ POST } = await import("@/app/api/rerecord/route"));
  L = await import("@/lib/server/ledger");
  ({ alertFailure } = await import("@/lib/server/alertFailure"));
  ({ captureEvent } = await import("@/lib/server/telemetry"));
});

afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.ALERT_WEBHOOK_URL;
  delete process.env.VERCEL_GIT_COMMIT_SHA;
});

beforeEach(() => {
  calls = [];
  usage = 0;
  vi.mocked(alertFailure).mockClear();
  vi.mocked(captureEvent).mockClear();
  webhookHits = [];
  speechFails = false;
  speechRefuses = false;
  speechUnpaid = false;
  speechFailsForVoice = "";
  budgetNull = false;
  chargeOverride = undefined;
  chargeCalls = 0;
  session.value = null;
  (limits as unknown as { adultExplicitTtsProvider: string | null; adultTtsCandidates: unknown[] }).adultExplicitTtsProvider = null;
  (limits as unknown as { adultTtsCandidates: unknown[] }).adultTtsCandidates = [
    { id: "orpheus-tara", model: "canopylabs/orpheus-3b-0.1-ft", voice: "tara", atomic: false },
  ];
  delete process.env.SPEECH_ENABLED;
  delete process.env.ADULT_TIER_ENABLED;
  delete process.env.ADULT_TIER_EMAILS;
  L.setLedger(new L.MemoryLedger());
  L.resetAlerts();
});

let ipN = 0;
const req = (body: unknown) =>
  new Request("http://localhost/api/rerecord", {
    method: "POST",
    headers: { "X-Neville-Voice-Contract": "fixed-v1", "Content-Type": "application/json", "x-real-ip": `10.0.0.${++ipN}` },
    body: JSON.stringify(body),
  });
const script = { lines: ["Take a slow breath.", "You are calm and steady."], voiceId: null };
const paths = () => calls.map((c) => c.path.split("?")[0]);

describe("POST /api/rerecord", () => {
  it("records the script and returns audio", async () => {
    const res = await POST(req(script));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toMatch(/^audio\//);
    expect(paths()).not.toContain("/chat/completions");
    // The default voice (orpheus-leah) is a PCM voice: one request per line, stitched.
    const speechCalls = calls.filter((c) => c.path.startsWith("/audio/speech"));
    expect(speechCalls).toHaveLength(2);
    expect((speechCalls[0]?.body as { input: string }).input).toBe("Take a slow breath.");
    expect((speechCalls[1]?.body as { input: string }).input).toBe("You are calm and steady.");
  });

  it("records a non-atomic PCM voice (HeyGen) line-by-line so pauses can be stitched", async () => {
    const res = await POST(req({ ...script, voiceId: "heygen-nadine" }));
    expect(res.status).toBe(200);
    const speechCalls = calls.filter((c) => c.path.startsWith("/audio/speech"));
    expect(speechCalls).toHaveLength(2);
    expect((speechCalls[0]?.body as { input: string }).input).toBe("Take a slow breath.");
    expect((speechCalls[1]?.body as { input: string }).input).toBe("You are calm and steady.");
  });

  it("applies the speedStep to a non-atomic voice re-record (web library fix)", async () => {
    const res = await POST(req({ ...script, voiceId: "heygen-nadine", speedStep: "faster" }));
    expect(res.status).toBe(200);
    const speechCalls = calls.filter((c) => c.path.startsWith("/audio/speech"));
    const V = await import("@/lib/voice/options");
    const faster = V.SPEED_OPTIONS.find((o) => o.id === "faster")!;
    expect((speechCalls[0]?.body as { speed: number }).speed).toBe(faster.speed);
  });

  it("applies cadenceStep to a non-atomic PCM voice re-record so silence gaps use the right pauseMs", async () => {
    const res = await POST(req({ ...script, voiceId: "heygen-nadine", cadenceStep: "long" }));
    expect(res.status).toBe(200);
    const speechCalls = calls.filter((c) => c.path.startsWith("/audio/speech"));
    expect(speechCalls).toHaveLength(2);
    expect((speechCalls[0]?.body as { input: string }).input).toBe("Take a slow breath.");
    expect((speechCalls[1]?.body as { input: string }).input).toBe("You are calm and steady.");
  });

  it("applies tone-derived speed to an atomic (Gemini) voice re-record", async () => {
    const D = await import("@/lib/delivery");
    const pace = D.resolvePace(undefined);
    const toneOpt = D.resolveTone("sleep");
    const expectedSpeed = D.speedFor(pace, toneOpt);
    const calmSpeed = D.speedFor(pace, D.resolveTone(undefined));
    expect(expectedSpeed).not.toBe(calmSpeed);

    const res = await POST(req({ ...script, voiceId: "gemini-achernar", tone: "sleep" }));
    expect(res.status).toBe(200);
    const speech = calls.find((c) => c.path.startsWith("/audio/speech"));
    expect((speech?.body as { speed: number }).speed).toBe(expectedSpeed);
  });

  it("AT-943-3: a provider account out of money says the spending limit, never to try again", async () => {
    speechUnpaid = true;
    const res = await POST(req(script));
    expect(res.status).toBe(429);
    const body = (await res.json()) as { code: string; error: string; hint?: string };
    expect(body.code).toBe("budget_spent");
    expect(body.error).not.toMatch(/try again/i);
    expect(body.hint).toBeUndefined();
  });

  it("error replies name the build that answered (X-Build), for the copied failure reference (#715)", async () => {
    speechFails = true;
    expect((await POST(req(script))).headers.get("X-Build")).toBe("0123abcd");
  });

  it("quota refusals carry the attempt id and X-Build like every other error reply (#715)", async () => {
    usage = limits.spendCeilingUsd * 2.5;
    const ceiling = await POST(req(script));
    expect(ceiling.status).toBe(429);
    expect(ceiling.headers.get("X-Build")).toBe("0123abcd");
    const ceilingId = ceiling.headers.get("X-Attempt-Id");
    expect(ceilingId).toMatch(/^[0-9a-f-]{36}$/);
    expect(((await ceiling.json()) as { attemptId?: string }).attemptId).toBe(ceilingId);

    usage = 0;
    const from = (ip: string, attemptId?: string) =>
      new Request("http://localhost/api/rerecord", {
        method: "POST",
        headers: { "X-Neville-Voice-Contract": "fixed-v1", "Content-Type": "application/json", "x-real-ip": ip, ...(attemptId ? { "X-Attempt-Id": attemptId } : {}) },
        body: JSON.stringify(script),
      });
    for (let i = 0; i < limits.perIpPerDay; i++) expect((await POST(from("10.7.7.7"))).status).toBe(200);
    const slot = await POST(from("10.7.7.7", "quota-attempt-00000001"));
    expect(slot.status).toBe(429);
    expect(slot.headers.get("X-Build")).toBe("0123abcd");
    expect(slot.headers.get("X-Attempt-Id")).toBe("quota-attempt-00000001");
    expect(((await slot.json()) as { attemptId?: string }).attemptId).toBe("quota-attempt-00000001");
  });

  it("records nothing at the spend ceiling, and does not ask the text model", async () => {
    usage = limits.spendCeilingUsd * 2.5;
    const res = await POST(req(script));
    expect(res.status).toBe(429);
    expect(paths()).not.toContain("/audio/speech");
  });

  it("is off when the kill switch is set", async () => {
    process.env.SPEECH_ENABLED = "false";
    const res = await POST(req(script));
    expect(res.status).toBe(503);
    expect(calls).toHaveLength(0);
  });

  it("refuses an over-long script before any paid call", async () => {
    const res = await POST(req({ lines: ["a".repeat(limits.maxScriptChars + 1)] }));
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("records the speech call in the ledger", async () => {
    await POST(req(script));
    const rows = await L.ledger().recent(10);
    expect(rows.map((r) => r.kind)).toEqual(["speech"]);
    // PCM stitching sends each line without a separator.
    expect(rows[0].chars).toBe("Take a slow breath.".length + "You are calm and steady.".length);
  });

  it("alerts once at 50%, again at 80%, and at 100% when recording stops", async () => {
    usage = limits.spendCeilingUsd * 0.55;
    await POST(req(script));
    await POST(req(script));
    usage = limits.spendCeilingUsd * 0.85;
    await POST(req(script));
    usage = limits.spendCeilingUsd * 1.25;
    const res = await POST(req(script));
    expect(res.status).toBe(429);
    await vi.waitFor(() => expect(webhookHits).toHaveLength(3));
    expect(webhookHits.map((h) => (h as { level: number }).level).sort((a, b) => a - b)).toEqual([50, 80, 100]);
    expect(webhookHits.some((h) => (h as { text: string }).text.includes("Recording has stopped"))).toBe(true);
  });

  it("successful recordings count against the visitor's daily slots", async () => {
    const from = (ip: string) =>
      new Request("http://localhost/api/rerecord", {
        method: "POST",
        headers: { "X-Neville-Voice-Contract": "fixed-v1", "Content-Type": "application/json", "x-real-ip": ip },
        body: JSON.stringify(script),
      });
    for (let i = 0; i < limits.perIpPerDay; i++) expect((await POST(from("10.9.9.9"))).status).toBe(200);
    expect((await POST(from("10.9.9.9"))).status).toBe(429);
  });

  it("records a failed recording as unpriced and not ok", async () => {
    speechFails = true;
    expect((await POST(req(script))).status).toBe(502);
    const rows = await L.ledger().recent(10);
    expect(rows[0]).toMatchObject({ kind: "speech", ok: false, estUsd: null });
  });

  it("records a platform refusal without retrying another voice", async () => {
    speechRefuses = true;
    const res = await POST(req({ ...script, voiceId: "gemini-charon" }));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "not_recordable" });
    const speechCalls = calls.filter((c) => c.path.startsWith("/audio/speech"));
    expect(speechCalls.length).toBeGreaterThan(0);
    for (const call of speechCalls) expect(call.body).toMatchObject({ voice: "Charon" });
    expect((await L.ledger().recent(10))[0]).toMatchObject({ kind: "speech", ok: false, estUsd: null });
    expect(alertFailure).not.toHaveBeenCalled();
    expect(captureEvent).toHaveBeenCalledWith("attempt_failed", expect.objectContaining({ route: "rerecord", step: "voice", reason: "voice_refused" }));
  });

  it.each([true, false])("publishes a restored balance for a platform refusal only after refund=%s", async (refunded) => {
    speechRefuses = true;
    const refund = vi.fn(async () => refunded);
    chargeOverride = { left: "3", refund, fulfil: async () => undefined };

    const res = await POST(req({ ...script, voiceId: "gemini-charon" }));
    const body = await res.json();

    expect(res.status).toBe(422);
    expect(body.code).toBe("not_recordable");
    expect(refund).toHaveBeenCalledOnce();
    if (refunded) {
      expect(body).toMatchObject({ creditReturned: true, creditsBalance: "4" });
    } else {
      expect(body).not.toHaveProperty("creditReturned");
      expect(body).not.toHaveProperty("creditsBalance");
    }
  });

  it("voice_failed carries a plain-words error and a hint with suggestions", async () => {
    speechFails = true;
    const res = await POST(req(script));
    expect(res.status).toBe(502);
    const j = await res.json() as { code: string; error: string; hint?: string };
    expect(j.code).toBe("voice_failed");
    expect(j.hint).toMatch(/try again/i);
    expect(j.hint).toMatch(/device.*voice|voice.*device/i);
  }, 15_000);

  it.each([true, false])("#887: refunds a failed voice-only change without trying another voice (original supplied: %s)", async (hasOriginal) => {
    speechFailsForVoice = "Charon";
    const refund = vi.fn(async () => true);
    const fulfil = vi.fn();
    chargeOverride = { left: "3", refund, fulfil };

    const res = await POST(req({
      ...script,
      ...(hasOriginal ? { originalLines: script.lines, originalVoiceId: "orpheus-leah" } : {}),
      hasUnrecordedEdit: false,
      voiceId: "gemini-charon",
    }));

    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({
      code: "voice_failed",
      error: expect.stringMatching(/try again/i),
      creditReturned: true,
      creditsBalance: "4",
    });
    expect(chargeCalls).toBe(1);
    expect(refund).toHaveBeenCalledOnce();
    expect(fulfil).not.toHaveBeenCalled();
    const speechCalls = calls.filter((c) => c.path === "/audio/speech");
    expect(speechCalls.length).toBeGreaterThan(0);
    for (const call of speechCalls) expect(call.body).toMatchObject({ voice: "Charon" });
  }, 15_000);

  it("#887: rejects an unavailable voice-only pick without charging or synthesizing", async () => {
    const res = await POST(req({
      ...script,
      originalLines: script.lines,
      originalVoiceId: "orpheus-leah",
      hasUnrecordedEdit: false,
      voiceId: "removed-voice",
    }));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "voice_failed", error: expect.stringMatching(/choose an available voice/i) });
    expect(chargeCalls).toBe(0);
    expect(paths()).not.toContain("/audio/speech");
  });

  it.each([
    { originalLines: ["The old script."], hasUnrecordedEdit: false },
    { originalLines: script.lines, hasUnrecordedEdit: true },
  ])("falls back to the default voice when the requested voice fails on a script edit (%j)", async (edit) => {
    speechFailsForVoice = "Charon";
    const refund = vi.fn(async () => true);
    const fulfil = vi.fn();
    chargeOverride = { left: "3", refund, fulfil };
    const res = await POST(req({ ...script, ...edit, hadRecording: true, originalVoiceId: "orpheus-leah", voiceId: "gemini-charon" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Voice-Id")).toBe("orpheus-leah");
    expect(fulfil).toHaveBeenCalledOnce();
    expect(refund).not.toHaveBeenCalled();
  }, 15_000);

  it("#887 round 2: refunds an ambiguous legacy Library request without fallback", async () => {
    speechFailsForVoice = "Charon";
    const refund = vi.fn(async () => true);
    const fulfil = vi.fn();
    chargeOverride = { left: "3", refund, fulfil };

    const res = await POST(req({
      ...script,
      originalLines: script.lines,
      hadRecording: true,
      originalVoiceId: "orpheus-leah",
      voiceId: "gemini-charon",
      listenerName: "Sam",
    }));

    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ code: "voice_failed", creditReturned: true, error: expect.stringMatching(/try again/i) });
    expect(chargeCalls).toBe(1);
    expect(fulfil).not.toHaveBeenCalled();
    expect(refund).toHaveBeenCalledOnce();
    for (const call of calls.filter((c) => c.path === "/audio/speech")) expect(call.body).toMatchObject({ voice: "Charon" });
  }, 15_000);

  it("returns voice_failed when both the requested voice and the default fail", async () => {
    speechFails = true;
    const res = await POST(req({ ...script, voiceId: "gemini-charon" }));
    expect(res.status).toBe(502);
    const j = await res.json() as { code: string };
    expect(j.code).toBe("voice_failed");
  }, 15_000);

  it("does not attempt fallback when the default voice itself fails", async () => {
    speechFails = true;
    const res = await POST(req(script));
    expect(res.status).toBe(502);
    const speechCalls = calls.filter((c) => c.path.startsWith("/audio/speech"));
    // No second (fallback) attempt — the requested voice IS the default.
    // tts.ts retries internally (up to 3 per chunk); orpheus-leah is PCM so 2 lines × 3 retries = 6 max.
    expect(speechCalls.length).toBeLessThanOrEqual(6);
  }, 15_000);

  it.each([true, false])("records a genuine edit in the fixed adult voice (contract=%s)", async (contract) => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "adult@test.com";
    session.value = { id: "adult-user", email: "adult@test.com" };
    const config: { adultExplicitTtsProvider: string | null } = limits;
    config.adultExplicitTtsProvider = "orpheus-tara";
    const fulfil = vi.fn();
    const refund = vi.fn();
    chargeOverride = { left: "3", refund, fulfil };
    // A script edit still records, while the dedicated provider overrides the picker.
    const request = req({ ...script, originalLines: ["The previous script."], originalVoiceId: "orpheus-tara", voiceId: "gemini-charon" });
    if (!contract) request.headers.delete("X-Neville-Voice-Contract");
    const res = await POST(request);
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Voice-Id")).toBe("orpheus-tara");
    expect(res.headers.get("X-Requested-Voice-Id")).toBe("gemini-charon");
    expect(res.headers.get("X-Voice-Route")).toBe("adult");
    const speechCalls = calls.filter((c) => c.path.startsWith("/audio/speech"));
    expect(speechCalls.length).toBeGreaterThan(0);
    for (const call of speechCalls) expect(call.body).toMatchObject({ voice: "tara" });
    expect(chargeCalls).toBe(1);
    expect(fulfil).toHaveBeenCalledOnce();
    expect(refund).not.toHaveBeenCalled();
  });

  it.each([undefined, "orpheus-tara"])("refuses ambiguous installed-client requests before charging (saved voice=%s)", async originalVoiceId => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "adult@test.com";
    session.value = { id: "adult-user", email: "adult@test.com" };
    (limits as unknown as { adultExplicitTtsProvider: string | null }).adultExplicitTtsProvider = "orpheus-tara";
    const fulfil = vi.fn();
    chargeOverride = { left: "3", refund: vi.fn(), fulfil };
    // Legacy Library omits both the saved voice and comparison; partial provenance is also ambiguous.
    const legacy = req({ lines: ["My genuinely edited script."], originalVoiceId, voiceId: "gemini-charon" });
    legacy.headers.delete("X-Neville-Voice-Contract");
    const res = await POST(legacy);
    expect(res.status).toBe(426);
    expect(chargeCalls).toBe(0);
    expect(fulfil).not.toHaveBeenCalled();
    expect(calls.filter(c => c.path.startsWith("/audio/speech"))).toHaveLength(0);
  });

  it.each([true, false])("refuses a dedicated voice-only change before reserving a credit (contract=%s)", async (contract) => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "adult@test.com";
    session.value = { id: "adult-user", email: "adult@test.com" };
    (limits as unknown as { adultExplicitTtsProvider: string | null }).adultExplicitTtsProvider = "orpheus-tara";
    const request = req({ ...script, originalLines: script.lines, originalVoiceId: "orpheus-tara", voiceId: "gemini-charon" });
    if (!contract) request.headers.delete("X-Neville-Voice-Contract");
    const res = await POST(request);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "voice_fixed", error: expect.stringMatching(/recording has a fixed voice/i) });
    expect(chargeCalls).toBe(0);
    expect(calls.filter((c) => c.path.startsWith("/audio/speech"))).toHaveLength(0);
  });

  it("does not fall back to an ordinary voice when the configured dedicated voice fails", async () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "adult@test.com";
    session.value = { id: "adult-user", email: "adult@test.com" };
    (limits as unknown as { adultExplicitTtsProvider: string | null; adultTtsCandidates: unknown[] }).adultExplicitTtsProvider = "dedicated";
    (limits as unknown as { adultTtsCandidates: unknown[] }).adultTtsCandidates = [
      { id: "dedicated", model: "dedicated/provider", voice: "dedicated-voice", atomic: false },
    ];
    speechFailsForVoice = "dedicated-voice";

    const res = await POST(req({ ...script, voiceId: "dedicated" }));
    expect(res.status).toBe(502);
    const speechCalls = calls.filter((c) => c.path.startsWith("/audio/speech"));
    expect(speechCalls.length).toBeGreaterThan(0);
    expect(speechCalls.every((c) => (c.body as { voice: string }).voice === "dedicated-voice")).toBe(true);
  }, 15_000);

  it("sets a request-wide deadline even when paywall is off — P1 regression fix (fails on main)", async () => {
    const paywall = await import("@/lib/server/paywall");
    const spy = vi.spyOn(paywall, "voiceBudget");

    await POST(req({ ...script, voiceId: "gemini-charon" }));

    const states = spy.mock.calls.map(([s]) => s);
    spy.mockRestore();

    expect(states.length).toBeGreaterThan(0);
    for (const s of states) {
      expect(s.deadlineAt).toBeDefined();
    }
  }, 15_000);

  // --- #347: minor-age pre-check ---

  it("pre-check blocks '17-year-old' before any paid call and returns 422", async () => {
    const res = await POST(req({ lines: ["A 17-year-old is here.", "You are calm."], voiceId: null }));
    expect(res.status).toBe(422);
    const j = await res.json() as { code: string };
    expect(j.code).toBe("not_recordable");
    expect(calls.filter((c) => c.path.startsWith("/audio/speech"))).toHaveLength(0);
  });

  it("pre-check blocks 'sixteen year old' before any paid call", async () => {
    const res = await POST(req({ lines: ["Sixteen year old girl.", "You are calm."], voiceId: null }));
    expect(res.status).toBe(422);
    expect(calls.filter((c) => c.path.startsWith("/audio/speech"))).toHaveLength(0);
  });

  it("'twenty two year old women' is not pre-blocked — passes through to recording", async () => {
    const res = await POST(req({ lines: ["Twenty two year old women adore you.", "You are calm."], voiceId: null }));
    expect(res.status).toBe(200);
  });

  it("'22-year-old woman' is not pre-blocked — passes through to recording", async () => {
    const res = await POST(req({ lines: ["A 22-year-old woman smiles at you.", "You are calm."], voiceId: null }));
    expect(res.status).toBe(200);
  });

  it("pre-check catches '17 year old' split across adjacent lines", async () => {
    const res = await POST(req({ lines: ["I am with a 17", "year old friend."], voiceId: null }));
    expect(res.status).toBe(422);
    const j = await res.json() as { code: string };
    expect(j.code).toBe("not_recordable");
    expect(calls.filter((c) => c.path.startsWith("/audio/speech"))).toHaveLength(0);
  });

  it("pre-check blocks age 0 ('0 year old')", async () => {
    const res = await POST(req({ lines: ["A 0 year old baby is here.", "You are calm."], voiceId: null }));
    expect(res.status).toBe(422);
    expect(calls.filter((c) => c.path.startsWith("/audio/speech"))).toHaveLength(0);
  });

  it("pre-check blocks age 0 ('zero year old')", async () => {
    const res = await POST(req({ lines: ["A zero year old child.", "You are calm."], voiceId: null }));
    expect(res.status).toBe(422);
    expect(calls.filter((c) => c.path.startsWith("/audio/speech"))).toHaveLength(0);
  });

  it("pre-check blocks minor age in listenerName", async () => {
    const res = await POST(req({ lines: ["You are calm and at ease."], voiceId: null, listenerName: "My 15 year old" }));
    expect(res.status).toBe(422);
    expect(calls.filter((c) => c.path.startsWith("/audio/speech"))).toHaveLength(0);
    const j = await res.json() as { code: string; hint: string };
    expect(j.code).toBe("not_recordable");
    expect(j.hint).toContain("listener name");
  });
});

// ─── #809: benign line on an allowlisted account must not be blocked ─────────

describe("#809: exact blocked line on an allowlisted account reaches TTS", () => {
  it("records the line without a block or vet call", async () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "tim@test.example";
    session.value = { id: "tim", email: "tim@test.example" };
    (limits as unknown as { adultExplicitTtsProvider: string }).adultExplicitTtsProvider = "orpheus-tara";
    const res = await POST(
      req({ lines: ["Tim, she gave you confidence to make friends with anyone."], voiceId: null, hadRecording: false }),
    );
    expect(res.status).toBe(200);
    const speechCalls = calls.filter((c) => c.path.startsWith("/audio/speech"));
    expect(speechCalls.length).toBeGreaterThanOrEqual(1);
  });
});

// ─── #715: every reply names its attempt and the build that answered ─────────

describe("#715: every /api/rerecord exit carries X-Attempt-Id and X-Build", () => {
  const sent = (attemptId: string, body: unknown = script) =>
    new Request("http://localhost/api/rerecord", {
      method: "POST",
      headers: { "X-Neville-Voice-Contract": "fixed-v1", "Content-Type": "application/json", "x-real-ip": `10.4.4.${++ipN}`, "X-Attempt-Id": attemptId },
      body: JSON.stringify(body),
    });
  const exits: [string, number, () => unknown][] = [
    ["guard: kill switch", 503, () => { process.env.SPEECH_ENABLED = "false"; }],
    ["guard: over-long script", 400, () => undefined],
    ["refusal: spend ceiling", 429, () => { usage = limits.spendCeilingUsd * 2.5; }],
    ["refusal: minor age pre-check", 422, () => undefined],
    ["timeout: no voice budget left", 504, () => { budgetNull = true; }],
    ["error: voice failed", 502, () => { speechFails = true; }],
    ["recording made", 200, () => undefined],
  ];
  for (const [name, status, arrange] of exits) {
    it(`${name} → ${status}`, async () => {
      arrange();
      const id = `rr-${status}-${name.replace(/\W+/g, "-")}`;
      const bodyForTest = name.includes("over-long")
        ? { lines: ["a".repeat(limits.maxScriptChars + 1)] }
        : name.includes("minor age")
          ? { lines: ["A 17-year-old is here."], voiceId: null }
          : script;
      const res = await POST(sent(id, bodyForTest));
      expect(res.status).toBe(status);
      expect(res.headers.get("X-Attempt-Id")).toBe(id);
      expect(res.headers.get("X-Support-Code")).toBe(id.replace(/-/g, "").slice(0, 8));
      expect(res.headers.get("X-Build")).toBe("0123abcd");
    });
  }
});

// ─── Slot accounting after spend ─────────────────────────────────────────────

testSlotAccounting({
  route: "rerecord",
  post: (request) => POST(request),
  request: (ip) => new Request("http://localhost/api/rerecord", {
    method: "POST",
    headers: { "X-Neville-Voice-Contract": "fixed-v1", "Content-Type": "application/json", "x-real-ip": ip },
    body: JSON.stringify(script),
  }),
  setSpeechFails: (fails) => { speechFails = fails; },
  ips: ["10.88.0.1", "10.88.0.2"],
});

it("refuses replacing a marked fixed voice after eligibility is lost before charging", async () => {
  const response = await POST(req({ ...script, originalVoiceId: "orpheus-tara", voiceId: "gemini-charon" }));
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ code: "voice_fixed_unavailable" });
  expect(chargeCalls).toBe(0);
  expect(calls.filter(c => c.path.startsWith("/audio/speech"))).toHaveLength(0);
});
it("preserves the original marked voice on a genuine edit regardless of the requested picker", async () => {
  process.env.ADULT_TIER_ENABLED = "true";
  process.env.ADULT_TIER_EMAILS = "adult@test.com";
  session.value = { id: "adult-user", email: "adult@test.com" };
  // Even a changed account default must not change the marked recording's voice.
  (limits as unknown as { adultExplicitTtsProvider: string }).adultExplicitTtsProvider = "different-default";
  const response = await POST(req({ lines: ["New words."], originalLines: ["Old words."], originalVoiceId: "orpheus-tara", voiceId: "gemini-charon" }));
  expect(response.status).toBe(200);
  expect(response.headers.get("X-Voice-Id")).toBe("orpheus-tara");
  expect(chargeCalls).toBe(1);
});
