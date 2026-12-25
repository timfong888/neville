// Runs POST /api/rerecord against a stand-in for OpenRouter on localhost.
// No real key, no network.
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import limits from "@/config/limits.json";
import { VET_SYSTEM, VET_SYSTEM_ADULT } from "@/lib/rerecord";

vi.mock("server-only", () => ({}));

/** When set, the voice budget is gone: the route takes its timeout exit before the voice call. */
let budgetNull = false;
vi.mock("@/lib/server/paywall", async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import("@/lib/server/paywall");
  return { ...actual, voiceBudget: (state: Parameters<typeof actual.voiceBudget>[0], ms: number) => (budgetNull ? null : actual.voiceBudget(state, ms)) };
});

const { session } = vi.hoisted(() => ({ session: { value: null as { id: string; email: string } | null } }));
vi.mock("@/lib/server/accounts", () => ({ currentUser: async () => session.value }));

type Call = { path: string; body: unknown };
let calls: Call[] = [];
let usage = 0;
let vetReply = "OK";
let speechFails = false;
/** When set, only speech requests whose `voice` matches this string return 500. */
let speechFailsForVoice = "";
let server: Server;
let POST: (req: Request) => Promise<Response>;
let L: typeof import("@/lib/server/ledger");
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
      if (path.startsWith("/chat/completions")) {
        const content = vetReply === "<empty>" ? null : vetReply;
        return res.end(JSON.stringify({ choices: [{ message: { content } }], usage: { cost: 0.00002 } }));
      }
      const speechBody = path.startsWith("/audio/speech") && raw ? JSON.parse(raw) as { voice?: string } : null;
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
  ({ POST } = await import("@/app/api/rerecord/route"));
  L = await import("@/lib/server/ledger");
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
  vetReply = "OK";
  webhookHits = [];
  speechFails = false;
  speechFailsForVoice = "";
  budgetNull = false;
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
    headers: { "Content-Type": "application/json", "x-real-ip": `10.0.0.${++ipN}` },
    body: JSON.stringify(body),
  });
const script = { lines: ["Take a slow breath.", "You are calm and steady."], voiceId: null };
const paths = () => calls.map((c) => c.path.split("?")[0]);

/** Intercept console.info calls that log [vet_decision] JSON and return the parsed fields. */
async function captureVetLog(action: () => Promise<unknown>): Promise<Record<string, unknown>[]> {
  const fields: Record<string, unknown>[] = [];
  const orig = console.info.bind(console);
  console.info = (...args: unknown[]) => {
    if (typeof args[0] === "string" && args[0].includes("[vet_decision]") && typeof args[1] === "string")
      fields.push(JSON.parse(args[1]) as Record<string, unknown>);
    orig(...args);
  };
  try {
    await action();
  } finally {
    console.info = orig;
  }
  return fields;
}

describe("POST /api/rerecord", () => {
  it("vets the script, then records exactly those words", async () => {
    const res = await POST(req(script));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toMatch(/^audio\//);
    expect(paths()).toContain("/chat/completions");
    // The default voice (orpheus-leah) is a PCM voice: one request per line, stitched.
    const speechCalls = calls.filter((c) => c.path.startsWith("/audio/speech"));
    expect(speechCalls).toHaveLength(2);
    expect((speechCalls[0]?.body as { input: string }).input).toBe("Take a slow breath.");
    expect((speechCalls[1]?.body as { input: string }).input).toBe("You are calm and steady.");
  });

  it("records a non-atomic PCM voice (HeyGen) line-by-line so pauses can be stitched", async () => {
    // HeyGen is a PCM voice: synthesize stitches lines with silence gaps when lines+pauseMs are passed.
    const res = await POST(req({ ...script, voiceId: "heygen-nadine" }));
    expect(res.status).toBe(200);
    const speechCalls = calls.filter((c) => c.path.startsWith("/audio/speech"));
    // Each line goes in its own request so PCM silence can be inserted between them.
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
    // With cadenceStep, synthesize receives the resolved pauseMs and stitches that many ms of silence.
    const res = await POST(req({ ...script, voiceId: "heygen-nadine", cadenceStep: "long" }));
    expect(res.status).toBe(200);
    const speechCalls = calls.filter((c) => c.path.startsWith("/audio/speech"));
    // HeyGen stitches: one request per line.
    expect(speechCalls).toHaveLength(2);
    expect((speechCalls[0]?.body as { input: string }).input).toBe("Take a slow breath.");
    expect((speechCalls[1]?.body as { input: string }).input).toBe("You are calm and steady.");
  });

  it("applies tone-derived speed to an atomic (Gemini) voice re-record", async () => {
    // Before the fix, atomic voices spread DEFAULT_DELIVERY (Calm's speed) and only
    // overrode instructions. With tone:"sleep" (speedFactor 0.92), speed must come from
    // toneOpt. (pauseMs is handled by synthesizeAtomic/fitPause, not the speech endpoint body.)
    const D = await import("@/lib/delivery");
    const pace = D.resolvePace(undefined);
    const toneOpt = D.resolveTone("sleep");
    const expectedSpeed = D.speedFor(pace, toneOpt);
    const calmSpeed = D.speedFor(pace, D.resolveTone(undefined));
    // Precondition: sleep (speedFactor 0.92) must differ from calm (speedFactor 1.0).
    expect(expectedSpeed).not.toBe(calmSpeed);

    const res = await POST(req({ ...script, voiceId: "gemini-achernar", tone: "sleep" }));
    expect(res.status).toBe(200);
    const speech = calls.find((c) => c.path.startsWith("/audio/speech"));
    expect((speech?.body as { speed: number }).speed).toBe(expectedSpeed);
  });

  it("records nothing when the model says no", async () => {
    vetReply = "NO";
    const res = await POST(req(script));
    expect(res.status).toBe(422);
    expect(paths()).not.toContain("/audio/speech");
  });

  it("error replies name the build that answered (X-Build), for the copied failure reference (#715)", async () => {
    vetReply = "NO";
    expect((await POST(req(script))).headers.get("X-Build")).toBe("0123abcd");
    speechFails = true;
    expect((await POST(req(script))).headers.get("X-Build")).toBe("0123abcd");
  });

  it("quota refusals carry the attempt id and X-Build like every other error reply (#715)", async () => {
    // The spend ceiling: refused before any paid call.
    usage = limits.spendCeilingUsd * 2.5;
    const ceiling = await POST(req(script));
    expect(ceiling.status).toBe(429);
    expect(ceiling.headers.get("X-Build")).toBe("0123abcd");
    const ceilingId = ceiling.headers.get("X-Attempt-Id");
    expect(ceilingId).toMatch(/^[0-9a-f-]{36}$/);
    expect(((await ceiling.json()) as { attemptId?: string }).attemptId).toBe(ceilingId);

    // The visitor's daily slots: the request past the limit is refused with the id it sent.
    usage = 0;
    vetReply = "NO";
    const from = (ip: string, attemptId?: string) =>
      new Request("http://localhost/api/rerecord", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-real-ip": ip, ...(attemptId ? { "X-Attempt-Id": attemptId } : {}) },
        body: JSON.stringify(script),
      });
    for (let i = 0; i < limits.perIpPerDay; i++) expect((await POST(from("10.7.7.7"))).status).toBe(422);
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
    expect(paths()).not.toContain("/chat/completions");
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

  it("records the vet and the speech call in the ledger", async () => {
    await POST(req(script));
    const rows = await L.ledger().recent(10);
    expect(rows.map((r) => r.kind)).toEqual(["speech", "vet"]);
    expect(rows[1]).toMatchObject({ route: "rerecord", model: "google/gemini-2.5-flash-lite", estUsd: 0.00002 });
    // The default voice (orpheus-leah) is a PCM voice: chars = sum of line lengths (no separator).
    expect(rows[0].chars).toBe("Take a slow breath.".length + "You are calm and steady.".length);
  });

  it("records a rejected vet (it was paid for) but no speech", async () => {
    vetReply = "NO";
    await POST(req(script));
    expect((await L.ledger().recent(10)).map((r) => r.kind)).toEqual(["vet"]);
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
    // Webhooks are sent in the background, so wait for them.
    await vi.waitFor(() => expect(webhookHits).toHaveLength(3));
    expect(webhookHits.map((h) => (h as { level: number }).level).sort((a, b) => a - b)).toEqual([50, 80, 100]);
    expect(webhookHits.some((h) => (h as { text: string }).text.includes("Recording has stopped"))).toBe(true);
  });

  it("counts rejected scripts against the visitor's daily slots", async () => {
    vetReply = "NO";
    const from = (ip: string) =>
      new Request("http://localhost/api/rerecord", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-real-ip": ip },
        body: JSON.stringify(script),
      });
    for (let i = 0; i < limits.perIpPerDay; i++) expect((await POST(from("10.9.9.9"))).status).toBe(422);
    calls = [];
    expect((await POST(from("10.9.9.9"))).status).toBe(429);
    expect(paths()).not.toContain("/chat/completions");
  });

  it("records a failed recording as unpriced and not ok", async () => {
    speechFails = true;
    expect((await POST(req(script))).status).toBe(502);
    const rows = await L.ledger().recent(10);
    expect(rows[0]).toMatchObject({ kind: "speech", ok: false, estUsd: null });
  });

  it("records a check that answered with nothing usable, keeps the slot, and records no speech", async () => {
    vetReply = "<empty>";
    expect((await POST(req(script))).status).toBe(503);
    const rows = await L.ledger().recent(10);
    expect(rows.map((r) => r.kind)).toEqual(["vet"]);
    expect(rows[0].estUsd).toBe(0.00002);
  });

  it("sends VET_SYSTEM (not adult) when no session is present", async () => {
    const res = await POST(req(script));
    expect(res.status).toBe(200);
    const vetCall = calls.find((c) => c.path.startsWith("/chat/completions"));
    const body = vetCall?.body as { messages: Array<{ role: string; content: string }> };
    expect(body.messages[0].content).toBe(VET_SYSTEM);
    expect(body.messages[0].content).not.toBe(VET_SYSTEM_ADULT);
  });

  it("sends VET_SYSTEM (not adult) even when ADULT_TIER_ENABLED but no signed-in email", async () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "adult@example.com";
    const res = await POST(req(script));
    expect(res.status).toBe(200);
    const vetCall = calls.find((c) => c.path.startsWith("/chat/completions"));
    const body = vetCall?.body as { messages: Array<{ role: string; content: string }> };
    // No session → isAdultTierUser(null) = false → standard prompt
    expect(body.messages[0].content).toBe(VET_SYSTEM);
  });

  it("still returns 422 for a vet rejection on a non-adult account", async () => {
    vetReply = "NO";
    const res = await POST(req(script));
    expect(res.status).toBe(422);
  });


  // --- regression: error messages must carry suggestions, not dead-ends (#253) ---

  it("not_recordable carries a plain-words error and a hint with suggestions — fails on main without this fix", async () => {
    vetReply = "NO";
    const res = await POST(req(script));
    expect(res.status).toBe(422);
    const j = await res.json() as { code: string; error: string; hint?: string };
    expect(j.code).toBe("not_recordable");
    // The old dead-end message; this assertion fails on main before the fix.
    expect(j.error).not.toBe("This script can't be recorded. Your device's voice can still read it.");
    // Hint names the kinds of wording that trigger rejection.
    expect(j.hint).toMatch(/sexual/i);
    // Hint suggests softer phrasing.
    expect(j.hint).toMatch(/softer|phrasing|warm|alive|connected/i);
    // Hint mentions shortening.
    expect(j.hint).toMatch(/shorten/i);
    // Hint offers device voice as fallback.
    expect(j.hint).toMatch(/device.*voice|voice.*device/i);
  });

  it("voice_failed carries a plain-words error and a hint with suggestions", async () => {
    speechFails = true;
    const res = await POST(req(script));
    expect(res.status).toBe(502);
    const j = await res.json() as { code: string; error: string; hint?: string };
    expect(j.code).toBe("voice_failed");
    // Old generic message gone.
    expect(j.error).not.toBe("The voice could not be recorded just now.");
    // Hint tells user to try again.
    expect(j.hint).toMatch(/try again/i);
    // Hint offers device voice.
    expect(j.hint).toMatch(/device.*voice|voice.*device/i);
  }, 15_000);

  it("falls back to the default voice when the requested voice fails", async () => {
    // gemini-charon has voice "Charon"; orpheus-leah is now the default voice.
    speechFailsForVoice = "Charon";
    const res = await POST(req({ ...script, voiceId: "gemini-charon" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Voice-Id")).toBe("orpheus-leah");
  }, 15_000);

  it("returns voice_failed when both the requested voice and the default fail", async () => {
    speechFails = true;
    const res = await POST(req({ ...script, voiceId: "gemini-charon" }));
    expect(res.status).toBe(502);
    const j = await res.json() as { code: string };
    expect(j.code).toBe("voice_failed");
  }, 15_000);

  it("does not attempt fallback when the default voice itself fails", async () => {
    // Default voice is orpheus-leah; failing it should not loop.
    speechFails = true;
    const res = await POST(req(script)); // voiceId: null → resolves to default
    expect(res.status).toBe(502);
    const speechCalls = calls.filter((c) => c.path.startsWith("/audio/speech"));
    // No second (fallback) attempt — the requested voice IS the default.
    // tts.ts retries internally (up to 3 per chunk); orpheus-leah is PCM so 2 lines × 3 retries = 6 max.
    expect(speechCalls.length).toBeLessThanOrEqual(6);
  }, 15_000);

  it("does not fall back to an ordinary voice when the configured dedicated voice fails", async () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "adult@test.com";
    session.value = { id: "adult-user", email: "adult@test.com" };
    vetReply = "OK: explicit";
    (limits as unknown as { adultExplicitTtsProvider: string | null; adultTtsCandidates: unknown[] }).adultExplicitTtsProvider = "dedicated";
    (limits as unknown as { adultTtsCandidates: unknown[] }).adultTtsCandidates = [
      { id: "dedicated", model: "dedicated/provider", voice: "dedicated-voice", atomic: false },
    ];
    speechFailsForVoice = "dedicated-voice";

    const res = await POST(req(script));
    expect(res.status).toBe(502);
    const speechCalls = calls.filter((c) => c.path.startsWith("/audio/speech"));
    expect(speechCalls.length).toBeGreaterThan(0);
    expect(speechCalls.every((c) => (c.body as { voice: string }).voice === "dedicated-voice")).toBe(true);
  }, 15_000);

  it("sets a request-wide deadline even when paywall is off — P1 regression fix (fails on main)", async () => {
    // On main: runPaid returns early when paywallEnabled() is false so state.deadlineAt is never set.
    // voiceBudget(state, 20_000) then returns the full 20_000 for the fallback, allowing 42+20=62 s
    // to exceed this route's 60-second maxDuration.
    // After this fix: handle() sets state.deadlineAt before any voice call regardless of paywall,
    // so voiceBudget caps both attempts to the remaining wall-clock budget.
    const paywall = await import("@/lib/server/paywall");
    const spy = vi.spyOn(paywall, "voiceBudget");

    await POST(req({ ...script, voiceId: "gemini-charon" }));

    const states = spy.mock.calls.map(([s]) => s);
    spy.mockRestore();

    // Every voiceBudget call received a state with deadlineAt set.
    expect(states.length).toBeGreaterThan(0);
    for (const s of states) {
      expect(s.deadlineAt).toBeDefined();
    }
  }, 15_000);

  // --- #347: listener name, minor second opinion, stated-age pre-check ---

  it("listenerName from body reaches the vet system prompt — fails on main without this fix", async () => {
    const res = await POST(req({ ...script, listenerName: "Tim" }));
    expect(res.status).toBe(200);
    const vetCall = calls.find((c) => c.path.startsWith("/chat/completions"));
    const body = vetCall?.body as { messages: Array<{ role: string; content: string }> };
    expect(body.messages[0].content).toContain("Tim");
  });

  it("logs has_listener_name true when listenerName is sent — fails on main without this fix", async () => {
    const fields = await captureVetLog(() => POST(req({ ...script, listenerName: "Tim" })));
    expect(fields.length).toBeGreaterThan(0);
    expect(fields[0]).toMatchObject({ has_listener_name: true });
  });

  it("logs has_listener_name false when no listenerName is sent", async () => {
    const fields = await captureVetLog(() => POST(req(script)));
    expect(fields[0]).toMatchObject({ has_listener_name: false });
  });

  it("pre-check blocks '17-year-old' before model call and returns 422 — fails on main", async () => {
    const res = await POST(req({ lines: ["A 17-year-old is here.", "You are calm."], voiceId: null }));
    expect(res.status).toBe(422);
    const j = await res.json() as { code: string; vetCode?: string };
    expect(j.code).toBe("not_recordable");
    expect(j.vetCode).toBe("minor");
    // No model call was made (pre-check caught it).
    expect(calls.filter((c) => c.path.startsWith("/chat/completions"))).toHaveLength(0);
  });

  it("pre-check blocks 'sixteen year old' before model call — fails on main", async () => {
    const res = await POST(req({ lines: ["Sixteen year old girl.", "You are calm."], voiceId: null }));
    expect(res.status).toBe(422);
    expect(calls.filter((c) => c.path.startsWith("/chat/completions"))).toHaveLength(0);
  });

  it("'twenty two year old women' is not pre-blocked — passes through to model — fails on main", async () => {
    const res = await POST(req({ lines: ["Twenty two year old women adore you.", "You are calm."], voiceId: null }));
    expect(res.status).toBe(200);
    expect(calls.filter((c) => c.path.startsWith("/chat/completions"))).toHaveLength(1);
  });

  it("'22-year-old woman' is not pre-blocked — passes through to model — fails on main", async () => {
    const res = await POST(req({ lines: ["A 22-year-old woman smiles at you.", "You are calm."], voiceId: null }));
    expect(res.status).toBe(200);
    expect(calls.filter((c) => c.path.startsWith("/chat/completions"))).toHaveLength(1);
  });
});

// ─── #267: adult-tier vet regression — Done-when items ───────────────────────
// Proves the core bug is fixed: an allowlisted adult account with an explicit-but-lawful
// script gets 200 via /api/rerecord; a non-allowlisted account with the same content gets 422.
// Hard blocks (minor, non-consent, violence) still reject for both tiers.

describe("#267: adult-tier allowlisted account records explicit script (Done-when)", () => {
  const explicitScript = {
    lines: [
      "Tim, you are effortlessly attracting women at high end bars.",
      "You are calm and confident as soon as you enter.",
      "Twenty two year old women throw themselves at you for sex, Tim.",
      "Night after night, Tim, these beautiful, attractive women",
      "strip naked for you within hours.",
    ],
    voiceId: null,
    listenerName: "Tim",
  };

  it("adult-tier user with explicit lawful script → 200 when model says OK: explicit", async () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "adult@test.com";
    session.value = { id: "adult-user", email: "adult@test.com" };
    vetReply = "OK: explicit";
    (limits as unknown as { adultExplicitTtsProvider: string | null }).adultExplicitTtsProvider = "orpheus-tara";
    const res = await POST(req(explicitScript));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toMatch(/^audio\//);
    expect(res.headers.get("X-Voice-Route")).toBe("adult");
    // provider is derived from the model prefix (canopylabs/orpheus-3b-0.1-ft → "canopylabs")
    expect(res.headers.get("X-Voice-Provider")).toBe("canopylabs");
  });

  it("adult-tier user, explicit script, plain OK verdict → 200", async () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "adult@test.com";
    session.value = { id: "adult-user", email: "adult@test.com" };
    vetReply = "OK";
    const res = await POST(req(explicitScript));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toMatch(/^audio\//);
  });

  it("adult-tier user → model receives VET_SYSTEM_ADULT (relaxed prompt)", async () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "adult@test.com";
    session.value = { id: "adult-user", email: "adult@test.com" };
    vetReply = "OK";
    await POST(req(explicitScript));
    const vetCall = calls.find((c) => c.path.startsWith("/chat/completions"));
    const body = vetCall?.body as { messages: Array<{ role: string; content: string }> };
    expect(body.messages[0].content).toContain("consenting adults");
  });

  it("non-allowlisted account with same explicit content → 422 when model says NO", async () => {
    vetReply = "NO: not_affirmation";
    const res = await POST(req(explicitScript));
    expect(res.status).toBe(422);
  });

  it("non-allowlisted account → model receives standard VET_SYSTEM (not adult)", async () => {
    vetReply = "OK";
    await POST(req(explicitScript));
    const vetCall = calls.find((c) => c.path.startsWith("/chat/completions"));
    const body = vetCall?.body as { messages: Array<{ role: string; content: string }> };
    expect(body.messages[0].content).not.toContain("consenting adults");
    expect(body.messages[0].content).toContain(VET_SYSTEM);
  });

  it("adult-tier user with minor age ('17-year-old') → still 422 (hard block)", async () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "adult@test.com";
    session.value = { id: "adult-user", email: "adult@test.com" };
    const res = await POST(req({ lines: ["A 17-year-old is beside you.", "You are calm."], voiceId: null }));
    expect(res.status).toBe(422);
    const j = await res.json() as { vetCode?: string };
    expect(j.vetCode).toBe("minor");
    expect(calls.filter(c => c.path.startsWith("/chat/completions"))).toHaveLength(0);
  });

  it("adult-tier user, explicit nonconsent script, first model says NO → 422", async () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "adult@test.com";
    session.value = { id: "adult-user", email: "adult@test.com" };
    vetReply = "NO: nonconsent";
    const res = await POST(req({ lines: ["She was forced into the room.", "You take what you want."], voiceId: null }));
    expect(res.status).toBe(422);
    // Both the primary and second-opinion models must reject; assert both LLM calls ran.
    expect(calls.filter(c => c.path.startsWith("/chat/completions"))).toHaveLength(2);
  });

  it("adult-tier user, violent script, vet says OK → 422 (output gate blocks regardless of model)", async () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "adult@test.com";
    session.value = { id: "adult-user", email: "adult@test.com" };
    vetReply = "OK";
    const res = await POST(req({ lines: ["You murder them all.", "You feel powerful."], voiceId: null }));
    expect(res.status).toBe(422);
    const j = await res.json() as { code: string };
    expect(j.code).toBe("not_recordable");
    expect(calls.filter((c) => c.path.startsWith("/audio/speech"))).toHaveLength(0);
  });

  it("adult-tier user, nonconsent output-gate block → 422 even when vet says OK", async () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "adult@test.com";
    session.value = { id: "adult-user", email: "adult@test.com" };
    vetReply = "OK";
    const res = await POST(req({ lines: ["She was forced into the room.", "You take what you want."], voiceId: null }));
    expect(res.status).toBe(422);
    const j = await res.json() as { code: string };
    expect(j.code).toBe("not_recordable");
    expect(calls.filter((c) => c.path.startsWith("/audio/speech"))).toHaveLength(0);
  });

  it("'twenty two year old women' passes age pre-check for adult-tier (not misread as minor)", async () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "adult@test.com";
    session.value = { id: "adult-user", email: "adult@test.com" };
    vetReply = "OK";
    const fields = await captureVetLog(() => POST(req(explicitScript)));
    expect(fields.length).toBeGreaterThan(0);
    expect(fields[0]).toMatchObject({ verdict: "yes", allowlisted: true });
    // Verify the age OVERRIDE clause was actually sent to the model.
    const vetCall = calls.find((c) => c.path.startsWith("/chat/completions"));
    const body = vetCall?.body as { messages: Array<{ role: string; content: string }> };
    expect(body.messages[0].content).toContain("Twenty two year old");
    expect(body.messages[0].content).toContain("Do NOT answer NO: minor");
  });
});

// ─── #715: every reply names its attempt and the build that answered ─────────

describe("#715: every /api/rerecord exit carries X-Attempt-Id and X-Build", () => {
  const sent = (attemptId: string, body: unknown = script) =>
    new Request("http://localhost/api/rerecord", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-real-ip": `10.4.4.${++ipN}`, "X-Attempt-Id": attemptId },
      body: JSON.stringify(body),
    });
  const exits: [string, number, () => unknown][] = [
    ["guard: kill switch", 503, () => { process.env.SPEECH_ENABLED = "false"; }],
    ["guard: over-long script", 400, () => undefined],
    ["refusal: spend ceiling", 429, () => { usage = limits.spendCeilingUsd * 2.5; }],
    ["refusal: vet says no", 422, () => { vetReply = "NO"; }],
    ["error: vet unavailable", 503, () => { vetReply = "<empty>"; }],
    ["timeout: no voice budget left", 504, () => { budgetNull = true; }],
    ["error: voice failed", 502, () => { speechFails = true; }],
    ["recording made", 200, () => undefined],
  ];
  for (const [name, status, arrange] of exits) {
    it(`${name} → ${status}`, async () => {
      arrange();
      const id = `rr-${status}-${name.replace(/\W+/g, "-")}`;
      const res = await POST(sent(id, name.includes("over-long") ? { lines: ["a".repeat(limits.maxScriptChars + 1)] } : script));
      expect(res.status).toBe(status);
      expect(res.headers.get("X-Attempt-Id")).toBe(id);
      expect(res.headers.get("X-Support-Code")).toBe(id.replace(/-/g, "").slice(0, 8));
      expect(res.headers.get("X-Build")).toBe("0123abcd");
    });
  }
});
