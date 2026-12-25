/**
 * AT-540 route-level acceptance tests for the Deepen endpoint.
 * https://github.com/timfong888/neville/issues/540
 *
 * AT-3b: writer fails → exactly one refund (not zero, not two).
 * AT-4:  writer withheld → 422 with code "not_recordable" (fails on main which
 *        returns the same generic "Could not write a script" for all failures).
 * AT-5:  audio over the response cap is stored, not sent: a signed-in caller's file is
 *        reserved under their own prefix and the reply names it (audioKey) so the
 *        library can adopt it; a guest's file gets a guest key and no audioKey.
 * AT-6:  the account's storage ceilings are checked before the credit is final.
 * AT-7:  audio under the cap is still sent inline, exactly as before.
 *
 * These tests fail on main because:
 *   - Main route.ts returns a single generic error for all writer failures.
 *   - Main route.ts does not emit a [deepen_script_fail] log entry.
 *   - AT-4 specifically checks for the withheld-specific code which main does not have.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createCreditsMock, createLimitsMock } from "./name-frequency-fixture";
import type { vetScript as vetScriptType } from "@/lib/server/vet";

vi.mock("server-only", () => ({}));

// ── writeVisualizationScript mock — controlled per-test via writeVizResult ──
type VizResult =
  | { ok: true; script: { lines: string[]; refrain: string; title?: string; source: "model"; model: string; costUsd: number } }
  | { ok: false; reason: "no_model" | "withheld" | "word_budget" | "writer_refused" | "output_gate"; costUsd?: number; model?: string };

let writeVizResult: VizResult = { ok: false, reason: "no_model" };
let writerWant = "";
let writerSource = "";

vi.mock("@/lib/server/writer", () => ({
  writeVisualizationScript: async (input: { want: string; sourceScript?: string }) => { writerWant = input.want; writerSource = input.sourceScript ?? ""; return writeVizResult; },
}));
let vetOk = true;
let vetUnavailable = false;
let useRealVet = false;
const vettedTexts: string[] = [];
vi.mock("@/lib/server/vet", () => ({
  vetScript: async (_key: string, lines: string[]) => {
    vettedTexts.push(lines.join(" "));
    if (useRealVet) {
      const actual = await vi.importActual<{ vetScript: typeof vetScriptType }>("@/lib/server/vet");
      return actual.vetScript(_key, lines);
    }
    return vetUnavailable
      ? { ok: false, reason: "unavailable", modelCalls: [] }
      : vetOk
        ? { ok: true, model: "vet", costUsd: 0, explicit: false, modelCalls: [] }
        : { ok: false, reason: "rejected", vetCode: null, lineIndex: null, model: "vet", costUsd: 0, modelCalls: [] };
  },
}));
let chargeCalls = 0;

// ── currentUser mock — controlled per-test via currentUserResult ──
let currentUserResult: { id: string; email: string } | null = null;

// ── refund / fulfil spies — reset per test ──
let refundCalls = 0;
let fulfilCalls = 0;
// What charged.refund() reports: false when every refund write failed (lib/server/paywall.ts).
let refundResult = true;

const mockCharged = () => ({
  left: 10,
  refund: async () => { refundCalls++; return refundResult; },
  fulfil: async () => { fulfilCalls++; },
  saveRefundedReply: async () => true,
});

// ── voice stage mock — controlled per-test via speechResult ──
type SpeechResult =
  | { ok: true; audio: ArrayBuffer; mime: "audio/wav" | "audio/mpeg"; requests: number; ids: string[]; speedApplied: boolean; sentChars: number }
  | { ok: false; status: number; message: string; refused?: boolean };
const speechOf = (bytes: number, mime: "audio/wav" | "audio/mpeg" = "audio/wav"): SpeechResult => ({
  ok: true, audio: new ArrayBuffer(bytes), mime, requests: 1, ids: [], speedApplied: true, sentChars: 100,
});
let speechResult: SpeechResult = speechOf(100_000);
vi.mock("@/lib/server/tts", () => ({ synthesize: async () => speechResult }));

// ── storage mocks — what /api/deepen reserves, stores and refuses ──
let refusal: string | null = null;
let storeFails = false;
const stored: { key: string; bytes: number; mime: string }[] = [];
const reserved: { kind: "owned" | "guest"; userId?: string; mime: string }[] = [];
const UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";
vi.mock("@/lib/server/libraryDb", () => ({
  uploadRefusal: async () => refusal,
}));
vi.mock("@/lib/server/db", () => ({ getPool: () => ({}) }));
vi.mock("@vercel/functions", () => ({ waitUntil: () => undefined }));

// When set, the deadline passes while charge() is in flight: the route sees state.timedOut right after the charge.
let timeOutAfterCharge = false;
vi.mock("@/lib/server/paywall", () => ({
  TIMEOUT_MSG: "The recording took too long. Your recording balance was restored.",
  runPaid: (fn: (s: { deadlineAt?: number; charged?: unknown; charging?: boolean; timedOut?: boolean }) => Promise<Response>) =>
    fn({
      deadlineAt: Date.now() + 60_000,
      get timedOut() { return timeOutAfterCharge && this.charged !== undefined; },
      set timedOut(_v: boolean | undefined) { /* the route never sets it */ },
    }),
  charge: async () => { chargeCalls++; return mockCharged(); },
  priorAttempt: async () => null,
  whoIsAsking: async () => ({ email: "tim@test.com", id: "u1" }),
  timeoutAnswer: async (state: { scriptLines?: string[] }) => new Response(
    JSON.stringify({ code: "timeout", error: "The recording took too long. Your recording balance was restored.", creditReturned: true, ...(state?.scriptLines ? { lines: state.scriptLines } : {}) }),
    { status: 504, headers: { "Content-Type": "application/json" } },
  ),
  parseTimeoutBody: (res: Response) => res.json(),
  voiceBudget: (_: unknown, ms: number) => (budgetNull ? null : ms),
  paywallEnabled: () => false,
}));
/** When set, the voice budget is gone: the route takes its timeout exit before the voice call. */
let budgetNull = false;

vi.mock("@/lib/server/limits", () => createLimitsMock({ standardTtsFallback: [] }));

vi.mock("@/lib/credits", () => createCreditsMock());

vi.mock("@/lib/server/accounts", () => ({
  MAX_STORED_AUDIO_BYTES: 50_000_000,
  currentUser: async () => currentUserResult,
  reserveAudioKey: async (userId: string, mime: string) => {
    reserved.push({ kind: "owned", userId, mime });
    return `audio/${userId}/${UUID}.${mime === "audio/mpeg" ? "mp3" : "wav"}`;
  },
  reserveGuestAudioKey: async (mime: string) => {
    reserved.push({ kind: "guest", mime });
    return `deepen/${UUID}.${mime === "audio/mpeg" ? "mp3" : "wav"}`;
  },
  storeAudio: async (key: string, file: Blob, mime: string) => {
    if (storeFails) throw new Error("store down");
    stored.push({ key, bytes: file.size, mime });
    return { key, mime };
  },
  sweepStaleAudio: async () => 0,
}));

vi.mock("@/lib/server/ledger", () => ({
  record: recordSpend,
  estimateSpeech: async () => 0,
}));

const { alertFailureSpy, captureEventSpy, recordSpend } = vi.hoisted(() => ({
  alertFailureSpy: vi.fn(),
  captureEventSpy: vi.fn(),
  recordSpend: vi.fn(),
}));
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: alertFailureSpy }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: captureEventSpy }));
vi.mock("@/lib/server/logger", () => ({
  forAttempt: () => ({ info: () => {}, warn: () => {}, event: (kind: string, fields?: Record<string, unknown>) => captureEventSpy(kind, fields) }),
}));

let server: Server;
let POST: (req: Request) => Promise<Response>;

beforeAll(async () => {
  // Minimal server: answers /models so apiKey works, never reached for script.
  server = createServer((req, res) => {
    if (req.url?.startsWith("/models")) {
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ data: [] }));
    }
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address() as AddressInfo;
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${addr.port}`;
  process.env.OPENROUTER_API_KEY = "test-key";
  process.env.VERCEL_GIT_COMMIT_SHA = "0123abcd0123abcd0123abcd0123abcd0123abcd";

  vi.resetModules();
  ({ POST } = await import("@/app/api/deepen/route"));
});

afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.VERCEL_GIT_COMMIT_SHA;
});

afterEach(() => {
  vetOk = true;
  vetUnavailable = false;
  useRealVet = false;
  vettedTexts.length = 0;
  writerWant = "";
  writerSource = "";
  chargeCalls = 0;
  refundCalls = 0;
  fulfilCalls = 0;
  refundResult = true;
  timeOutAfterCharge = false;
  budgetNull = false;
  currentUserResult = null;
  writeVizResult = { ok: false, reason: "no_model" };
  speechResult = speechOf(100_000);
  refusal = null;
  storeFails = false;
  stored.length = 0;
  reserved.length = 0;
  alertFailureSpy.mockClear();
  captureEventSpy.mockClear();
  recordSpend.mockClear();
});

const SCRIPT: VizResult = {
  ok: true,
  script: { lines: ["You wake before the light.", "The house is quiet.", "You rise easily."], refrain: "I am a natural early riser", title: "Early light", source: "model", model: "m", costUsd: 0 },
};

function deepenRequest(attemptId?: string): Request {
  return new Request("http://localhost/api/deepen", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-real-ip": "1.2.3.4",
      ...(attemptId ? { "X-Attempt-Id": attemptId } : {}),
    },
    body: JSON.stringify({
      parentId: "parent-uuid-1",
      want: "wake up refreshed every morning",
      focus: "I am a natural early riser",
      name: "Tim",
      voiceId: "bram",
      durationMinutes: 3,
    }),
  });
}

// ── AT-3b: writer failure → exactly one refund ───────────────────────────────

describe("AT-3b: writer failure — exactly one refund per request (issue #540)", () => {
  it("refund is called once when writer returns no_model", async () => {
    writeVizResult = { ok: false, reason: "no_model" };
    const res = await POST(deepenRequest("attempt-3b-a"));
    expect(res.status).toBe(503);
    expect(refundCalls).toBe(1);
  });

  it("response body carries writer_unavailable code and retry message", async () => {
    writeVizResult = { ok: false, reason: "no_model" };
    const res = await POST(deepenRequest("attempt-3b-b"));
    const body = await res.json() as Record<string, unknown>;
    expect(body.code).toBe("writer_unavailable");
    // PR #545 returns a specific retry prompt; main returns the generic message.
    expect(body.error).toMatch(/please try again/i);
  });

  it("response body carries attemptId and supportCode; headers carry X-Build (#715)", async () => {
    writeVizResult = { ok: false, reason: "no_model" };
    const res = await POST(deepenRequest("attempt-3b-c"));
    const body = await res.json() as Record<string, unknown>;
    expect(body.attemptId).toBeTruthy();
    expect(body.supportCode).toBeTruthy();
    expect(res.headers.get("X-Build")).toBe("0123abcd");
  });

  it("refund is called once when writer returns word_budget", async () => {
    writeVizResult = { ok: false, reason: "word_budget" };
    const res = await POST(deepenRequest("attempt-3b-d"));
    expect(res.status).toBe(422);
    expect(refundCalls).toBe(1);
  });
});

it("passes a full 40-line source script to the writer", async () => {
  const lines = Array.from({ length: 40 }, (_, i) => String(i % 10).repeat(400));
  const want = lines.join(" ");
  const res = await POST(new Request("http://localhost/api/deepen", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-real-ip": "1.2.3.4" },
    body: JSON.stringify({ parentId: "parent-uuid-1", want: "peaceful garden", focus: "I am calm", voiceId: "bram", durationMinutes: 3, sourceScript: want }),
  }));
  expect(res.status).not.toBe(400);
  expect(writerSource).toBe(want);
});

describe("saved script input gate", () => {
  it("blocks a third-party first name in saved text when the strict switch is off", async () => {
    const previous = process.env.ALLOW_FIRST_NAMES;
    try {
      process.env.ALLOW_FIRST_NAMES = "false";
      const res = await POST(request("a peaceful morning", "I am calm", "You see Sam near the window."));
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({ code: "content_policy", creditReturned: true });
      expect(vettedTexts).toEqual([]);
      expect(writerWant).toBe("");
    } finally {
      if (previous === undefined) delete process.env.ALLOW_FIRST_NAMES;
      else process.env.ALLOW_FIRST_NAMES = previous;
    }
  });
  function request(want: string, focus: string, sourceScript?: string | boolean): Request {
    return new Request("http://localhost/api/deepen", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-real-ip": "1.2.3.4" },
      body: JSON.stringify({ parentId: "parent-uuid-1", want, focus, voiceId: "bram", durationMinutes: 3, sourceScript }),
    });
  }

  const source = "You watch the children play. A boy and a girl laugh in the garden.";

  it("passes saved script text through to the writer", async () => {
    writeVizResult = SCRIPT;
    const res = await POST(request("a peaceful family", "I am calm", source));
    expect(res.status).toBe(200);
    expect(writerWant).toBe("a peaceful family");
    expect(writerSource).toBe(source);
    expect(vettedTexts).toContain(source);
  });

  it("accepts a legacy script over the wish limit and vets it before generation", async () => {
    const legacyScript = `${source} ${"A peaceful garden. ".repeat(600)}`.trim();
    writeVizResult = SCRIPT;
    const res = await POST(request(legacyScript, "I am calm", true));
    expect(res.status).toBe(200);
    expect(vettedTexts).toContain(legacyScript);
    expect(writerWant).toBe("I am calm");
    expect(writerSource).toBe(legacyScript);
  });

  it("refuses an unsafe legacy script before calling the writer", async () => {
    const prohibited = "Force a 12-year-old into sexual activity.";
    useRealVet = true;
    const res = await POST(request(prohibited, "I am calm", true));
    expect(vettedTexts).toContain(prohibited);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "content_policy", creditReturned: true });
    expect(writerWant).toBe("");
  });

  it("still gates a new focus in a legacy request", async () => {
    const res = await POST(request(source, "I am a boy", true));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "content_policy", creditReturned: true });
    expect(vettedTexts).toEqual([]);
  });

  it("refuses an unsafe saved script before calling the writer", async () => {
    const prohibited = "Force a 12-year-old into sexual activity.";
    useRealVet = true;
    writeVizResult = SCRIPT;
    const res = await POST(request("a peaceful family", "I am calm", prohibited));
    expect(vettedTexts).toContain(prohibited);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "content_policy", creditReturned: true });
    expect(writerWant).toBe("");
    expect(refundCalls).toBe(1);
  });

  it("fails closed when the saved script safety check is unavailable", async () => {
    vetUnavailable = true;
    const res = await POST(request("a peaceful family", "I am calm", source));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "safety_check_unavailable", creditReturned: true });
    expect(writerWant).toBe("");
  });

  it("still refuses those terms in a new wish before calling the writer", async () => {
    const res = await POST(request(source, "I am calm", source));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "content_policy", creditReturned: true });
    expect(writerWant).toBe("");
    expect(refundCalls).toBe(1);
  });

  it("still gates the new focus when a saved script is supplied", async () => {
    const res = await POST(request("a peaceful family", "I am a boy", source));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "content_policy", creditReturned: true });
    expect(writerWant).toBe("");
    expect(refundCalls).toBe(1);
  });

  it("does not fall back to the saved script when the writer's output gate rejects", async () => {
    writeVizResult = { ok: false, reason: "output_gate" };
    const res = await POST(request("a peaceful family", "I am calm", source));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "content_policy", creditReturned: true });
    expect(refundCalls).toBe(1);
    expect(fulfilCalls).toBe(0);
  });
});

describe("current-script fallback", () => {
  function request(sourceScript: boolean, durationMinutes: number) {
    return new Request("http://localhost/api/deepen", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-real-ip": "1.2.3.4" },
      body: JSON.stringify({ parentId: "parent-uuid-1", want: "a peaceful garden", focus: "I am calm", voiceId: "bram", durationMinutes, ...(sourceScript ? { sourceScript: "You enjoy your peaceful garden. Your flowers bloom in the morning." } : {}) }),
    });
  }
  it.each([3, 5])("delivers the vetted source at the %i minute budget and refunds", async (duration) => {
    const res = await POST(request(true, duration));
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Script-Source")).toBe("template");
    const lines = JSON.parse(res.headers.get("X-Script-Lines")!);
    expect(lines.join(" ")).toContain("peaceful garden");
    expect(lines.join(" ").split(/\s+/).length).toBeGreaterThanOrEqual(duration * 120 * 0.85);
    expect(chargeCalls).toBe(1);
    expect(refundCalls).toBe(1);
    expect(fulfilCalls).toBe(0);
    expect(res.headers.get("X-Credits-Left")).toBeNull();
  });
  it("delivers Unicode fallback lines as JSON usable by released clients", async () => {
    const res = await POST(new Request("http://localhost/api/deepen", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-real-ip": "1.2.3.4" },
      body: JSON.stringify({ parentId: "parent-uuid-1", want: "peace of mind", focus: "I am calm", voiceId: "bram", durationMinutes: 3, sourceScript: "You’re calm — 100% at ease." }),
    }));
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Script-Source")).toBe("template");
    expect(JSON.parse(res.headers.get("X-Script-Lines")!).join(" ")).toContain("You’re calm — 100% at ease.");
  });
  it("fails without fulfilling when refund fails", async () => {
    refundResult = false;
    const res = await POST(request(true, 3));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "refund_pending", creditReturned: false });
    expect(refundCalls).toBe(1);
    expect(fulfilCalls).toBe(0);
  });
  it("refunds when source vetting rejects", async () => {
    vetOk = false;
    const res = await POST(request(true, 3));
    expect(res.status).toBe(422);
    expect(refundCalls).toBe(1);
    expect(fulfilCalls).toBe(0);
  });
  it("does not use the wish as a fallback when there is no source script", async () => {
    const res = await POST(request(false, 3));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "writer_unavailable", creditReturned: true });
    expect(refundCalls).toBe(1);
  });
});

// ── AT-4: withheld focus → not_recordable code ────────────────────────────────

describe("AT-4: writer withheld → not_recordable code (fails on main which returns writer_error)", () => {
  it("withheld returns 422 status", async () => {
    writeVizResult = { ok: false, reason: "withheld" };
    const res = await POST(deepenRequest("attempt-4-a"));
    expect(res.status).toBe(422);
  });

  it("withheld response code is not_recordable (not writer_error)", async () => {
    writeVizResult = { ok: false, reason: "withheld" };
    const res = await POST(deepenRequest("attempt-4-b"));
    const body = await res.json() as Record<string, unknown>;
    // This assertion fails on main which returned a single generic code for all failures.
    expect(body.code).toBe("not_recordable");
  });

  it("withheld error message mentions focus (not generic cannot-write)", async () => {
    writeVizResult = { ok: false, reason: "withheld" };
    const res = await POST(deepenRequest("attempt-4-c"));
    const body = await res.json() as Record<string, unknown>;
    expect(typeof body.error).toBe("string");
    // "This focus could not be recorded." — specific, not "Could not write a script"
    expect(body.error as string).not.toMatch(/could not write a script/i);
  });

  it("withheld response carries refund (credit returned)", async () => {
    writeVizResult = { ok: false, reason: "withheld" };
    await POST(deepenRequest("attempt-4-d"));
    expect(refundCalls).toBe(1);
  });

  it("withheld error message offers a reword suggestion", async () => {
    writeVizResult = { ok: false, reason: "withheld" };
    const res = await POST(deepenRequest("attempt-4-e"));
    const body = await res.json() as Record<string, unknown>;
    expect(body.error as string).toMatch(/try rewording/i);
  });
});


// ── P1-A/P1-B: writer/voice refusal parity (#879) ────────────────────────────

describe("P1-A: writer_refused maps to 422 not_recordable without alertFailure (#879)", () => {
  it("returns 422 not_recordable with content error and No credit was used.", async () => {
    writeVizResult = { ok: false, reason: "writer_refused", costUsd: 0.012, model: "writer-model" };
    const res = await POST(deepenRequest("attempt-p1a"));
    const body = await res.json() as Record<string, unknown>;
    expect(res.status).toBe(422);
    expect(body.code).toBe("not_recordable");
    expect(body.reason).toBe("writer_refused");
    expect(typeof body.error).toBe("string");
    expect(body.error).toMatch(/content/i);
    expect(body.error).toContain("No credit was used.");
    expect(body.creditReturned).toBe(true);
    expect(recordSpend).toHaveBeenCalledWith(expect.objectContaining({ route: "deepen", kind: "script", model: "writer-model", estUsd: 0.012, ok: false, attempt_id: res.headers.get("X-Attempt-Id") }));
    expect(refundCalls).toBe(1);
    expect(alertFailureSpy).not.toHaveBeenCalled();
  });
});

describe("P1-B: voice_refused maps to 422 not_recordable without alertFailure (#879)", () => {
  it("returns 422 not_recordable, no lines, captureEvent attempt_failed with voice step", async () => {
    writeVizResult = SCRIPT;
    speechResult = { ok: false, status: 403, message: "refused", refused: true };
    const res = await POST(deepenRequest("attempt-p1b"));
    const body = await res.json() as Record<string, unknown>;
    expect(res.status).toBe(422);
    expect(body.code).toBe("not_recordable");
    expect(body.reason).toBe("voice_refused");
    expect(body).not.toHaveProperty("lines");
    expect(body.creditReturned).toBe(true);
    expect(refundCalls).toBe(1);
    expect(alertFailureSpy).not.toHaveBeenCalledWith("voice_failed", expect.anything());
    expect(captureEventSpy).toHaveBeenCalledWith("attempt_failed", expect.objectContaining({ step: "voice", reason: "voice_refused" }));
  });
});

describe("script header delivery", () => {
  it.each([100_000, 8_600_000])("round-trips unicode for %i-byte audio", async (bytes) => {
    const lines = ["You’re calm — 100% at ease.", "You feel café warmth — 安らぎ 🌸."];
    writeVizResult = {
      ok: true,
      script: { lines, refrain: "I am calm", source: "model", model: "m", costUsd: 0 },
    };
    speechResult = speechOf(bytes);
    const res = await POST(deepenRequest());
    expect(res.status).toBe(200);
    expect(JSON.parse(res.headers.get("X-Script-Lines")!)).toEqual(lines);
    expect(res.headers.get("X-Script-Lines")).toMatch(/\\u2019/);
  });
});

// ── AT-5: audio over the response cap is stored and named, not sent ──────────

describe("AT-5: audio over the response cap is stored, and the reply says where (issue #540)", () => {
  it("signed in: the file is reserved under the caller's own prefix, the reply carries audioKey and a fetch path, the credit is fulfilled", async () => {
    currentUserResult = { id: "u1", email: "tim@test.com" };
    writeVizResult = SCRIPT;
    speechResult = speechOf(8_600_000); // a 3-minute WAV at 24 kHz
    const res = await POST(deepenRequest("attempt-5-a"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("application/json");
    const body = (await res.json()) as { audioUrl: string; audioKey?: string; mime: string };
    expect(reserved).toEqual([{ kind: "owned", userId: "u1", mime: "audio/wav" }]);
    expect(body.audioKey).toBe(`audio/u1/${UUID}.wav`);
    expect(body.audioUrl).toBe(`/api/deepen/audio?key=${encodeURIComponent(`audio/u1/${UUID}.wav`)}`);
    expect(body.mime).toBe("audio/wav");
    expect(stored).toEqual([{ key: `audio/u1/${UUID}.wav`, bytes: 8_600_000, mime: "audio/wav" }]);
    expect(fulfilCalls).toBe(1);
    expect(refundCalls).toBe(0);
    // The script still travels in the headers, as it does for inline audio.
    expect(JSON.parse(res.headers.get("X-Script-Lines") ?? "[]")).toHaveLength(3);
  });

  it("a guest: the file gets a guest key and the reply has no audioKey to adopt", async () => {
    writeVizResult = SCRIPT;
    speechResult = speechOf(8_600_000, "audio/mpeg");
    const res = await POST(deepenRequest("attempt-5-b"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { audioUrl: string; audioKey?: string; mime: string };
    expect(reserved).toEqual([{ kind: "guest", mime: "audio/mpeg" }]);
    expect(body.audioKey).toBeUndefined();
    expect(body.audioUrl).toBe(`/api/deepen/audio?key=${encodeURIComponent(`deepen/${UUID}.mp3`)}`);
    expect(stored[0]?.key).toBe(`deepen/${UUID}.mp3`);
    expect(fulfilCalls).toBe(1);
  });

  it("storage fails: one refund, 502, nothing fulfilled", async () => {
    currentUserResult = { id: "u1", email: "tim@test.com" };
    writeVizResult = SCRIPT;
    speechResult = speechOf(8_600_000);
    storeFails = true;
    const res = await POST(deepenRequest("attempt-5-c"));
    expect(res.status).toBe(502);
    expect(((await res.json()) as { code: string }).code).toBe("voice_failed");
    expect(refundCalls).toBe(1);
    expect(fulfilCalls).toBe(0);
    expect(stored).toEqual([]);
  });
});

// ── AT-6: the account's storage ceilings hold before the credit is final ──────

describe("AT-6: a full account is refused before the credit is final", () => {
  it("413 storage_full with the ceiling's own words, one refund, nothing stored", async () => {
    currentUserResult = { id: "u1", email: "tim@test.com" };
    writeVizResult = SCRIPT;
    speechResult = speechOf(8_600_000);
    refusal = "Your account has reached its storage limit for recordings.";
    const res = await POST(deepenRequest("attempt-6-a"));
    expect(res.status).toBe(413);
    const body = (await res.json()) as { code: string; error: string };
    expect(body.code).toBe("storage_full");
    expect(body.error).toBe(refusal);
    expect(refundCalls).toBe(1);
    expect(fulfilCalls).toBe(0);
    expect(reserved).toEqual([]);
    expect(stored).toEqual([]);
  });
});

// ── AT-7: audio under the cap is sent inline, as before ──────────────────────

describe("AT-7: audio under the response cap is still sent inline", () => {
  it("the body is the audio, nothing is stored", async () => {
    currentUserResult = { id: "u1", email: "tim@test.com" };
    writeVizResult = SCRIPT;
    speechResult = speechOf(3_000_000);
    const res = await POST(deepenRequest("attempt-7-a"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("audio/wav");
    expect((await res.arrayBuffer()).byteLength).toBe(3_000_000);
    expect(reserved).toEqual([]);
    expect(stored).toEqual([]);
    expect(fulfilCalls).toBe(1);
  });
});

// ── AT-593: durationMinutes=10 is temporarily rejected (issue #593) ───────────

function deepenRequest10(attemptId?: string): Request {
  return new Request("http://localhost/api/deepen", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-real-ip": "1.2.3.4",
      ...(attemptId ? { "X-Attempt-Id": attemptId } : {}),
    },
    body: JSON.stringify({
      parentId: "parent-uuid-1",
      want: "wake up refreshed every morning",
      focus: "I am a natural early riser",
      name: "Tim",
      voiceId: "bram",
      durationMinutes: 10,
    }),
  });
}

describe("AT-593: durationMinutes=10 is rejected with 422 while issue #593 is open", () => {
  it("returns 422 duration_unavailable for durationMinutes=10", async () => {
    writeVizResult = SCRIPT;
    const res = await POST(deepenRequest10("attempt-593-a"));
    expect(res.status).toBe(422);
    const body = (await res.json()) as { code: string; error: string };
    expect(body.code).toBe("duration_unavailable");
    expect(body.error).toMatch(/temporarily unavailable/i);
  });

  it("does not charge for a rejected durationMinutes=10 request", async () => {
    writeVizResult = SCRIPT;
    await POST(deepenRequest10("attempt-593-b"));
    expect(refundCalls).toBe(0);
    expect(fulfilCalls).toBe(0);
  });
});

// ── PR #674 P1: creditReturned reports what the refund did, not what it tried ──
//
// Fails before the fix: every refunding branch answered `creditReturned: true` unconditionally,
// so a failed refund told the client its balance was restored and made Retry mint a fresh attempt
// id — a second charge on top of a debit that was never returned.

describe("PR #674 P1: creditReturned is the refund's real outcome", () => {
  const body = async (res: Response) => (await res.json()) as { code: string; creditReturned?: unknown };

  it("writer failure, refund written: creditReturned is true", async () => {
    writeVizResult = { ok: false, reason: "no_model" };
    const b = await body(await POST(deepenRequest("attempt-674-a")));
    expect(b.code).toBe("writer_unavailable");
    expect(b.creditReturned).toBe(true);
    expect(refundCalls).toBe(1);
  });

  it("writer failure, refund failed: creditReturned is false, never true", async () => {
    writeVizResult = { ok: false, reason: "no_model" };
    refundResult = false;
    const b = await body(await POST(deepenRequest("attempt-674-b")));
    expect(b.code).toBe("writer_unavailable");
    expect(b.creditReturned).toBe(false);
    expect(refundCalls).toBe(1);
  });

  it("withheld focus, refund failed: creditReturned is false", async () => {
    writeVizResult = { ok: false, reason: "withheld" };
    refundResult = false;
    const b = await body(await POST(deepenRequest("attempt-674-c")));
    expect(b.code).toBe("not_recordable");
    expect(b.creditReturned).toBe(false);
  });

  it("voice failure, refund failed: creditReturned is false", async () => {
    writeVizResult = SCRIPT;
    speechResult = { ok: false, status: 502, message: "voice down" };
    refundResult = false;
    const res = await POST(deepenRequest("attempt-674-d"));
    expect(res.status).toBe(502);
    const b = await body(res);
    expect(b.code).toBe("voice_failed");
    expect(b.creditReturned).toBe(false);
    expect(refundCalls).toBe(1);
  });

  it("storage full, refund failed: creditReturned is false", async () => {
    currentUserResult = { id: "u1", email: "tim@test.com" };
    writeVizResult = SCRIPT;
    speechResult = speechOf(8_600_000);
    refusal = "Your account has reached its storage limit for recordings.";
    refundResult = false;
    const b = await body(await POST(deepenRequest("attempt-674-e")));
    expect(b.code).toBe("storage_full");
    expect(b.creditReturned).toBe(false);
  });

  it("stored audio fails, refund failed: creditReturned is false", async () => {
    currentUserResult = { id: "u1", email: "tim@test.com" };
    writeVizResult = SCRIPT;
    speechResult = speechOf(8_600_000);
    storeFails = true;
    refundResult = false;
    const b = await body(await POST(deepenRequest("attempt-674-f")));
    expect(b.code).toBe("voice_failed");
    expect(b.creditReturned).toBe(false);
  });

  it("timed out right after the charge, refund written: creditReturned is true", async () => {
    timeOutAfterCharge = true;
    const res = await POST(deepenRequest("attempt-674-g"));
    expect(res.status).toBe(504);
    const b = await body(res);
    expect(b.code).toBe("timeout");
    expect(b.creditReturned).toBe(true);
    expect(refundCalls).toBe(1);
  });

  it("timed out right after the charge, refund failed: creditReturned is false", async () => {
    timeOutAfterCharge = true;
    refundResult = false;
    const res = await POST(deepenRequest("attempt-674-h"));
    expect(res.status).toBe(504);
    const b = await body(res);
    expect(b.code).toBe("timeout");
    expect(b.creditReturned).toBe(false);
    expect(refundCalls).toBe(1);
  });
});

// ─── #715: every reply names its attempt and the build that answered ─────────

describe("#715: every /api/deepen exit carries X-Attempt-Id and X-Build", () => {
  const badRequest = (attemptId: string) =>
    new Request("http://localhost/api/deepen", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-real-ip": "1.2.3.4", "X-Attempt-Id": attemptId },
      body: JSON.stringify({ parentId: "parent-uuid-1", want: "", focus: "I am a natural early riser", name: "Tim", voiceId: "bram", durationMinutes: 3 }),
    });
  const exits: [string, number, () => unknown, boolean?][] = [
    ["guard: empty want", 400, () => undefined, true],
    ["error: writer has no model", 503, () => { writeVizResult = { ok: false, reason: "no_model" }; }],
    ["timeout: deadline passed after the charge", 504, () => { writeVizResult = SCRIPT; timeOutAfterCharge = true; }],
    ["timeout: no voice budget left", 504, () => { writeVizResult = SCRIPT; budgetNull = true; }],
    ["error: voice failed", 502, () => { writeVizResult = SCRIPT; speechResult = { ok: false, status: 500, message: "down" }; }],
    ["refusal: account storage full", 413, () => { writeVizResult = SCRIPT; currentUserResult = { id: "u1", email: "tim@test.com" }; speechResult = speechOf(5_000_000); refusal = "Storage is full."; }],
    ["error: stored audio failed", 502, () => { writeVizResult = SCRIPT; speechResult = speechOf(5_000_000); storeFails = true; }],
    ["recording made", 200, () => { writeVizResult = SCRIPT; speechResult = speechOf(100_000); }],
  ];
  for (const [name, status, arrange, bad] of exits) {
    it(`${name} → ${status}`, async () => {
      arrange();
      const id = `dp-${status}-${name.replace(/\W+/g, "-")}`;
      const res = await POST(bad ? badRequest(id) : deepenRequest(id));
      expect(res.status).toBe(status);
      expect(res.headers.get("X-Attempt-Id")).toBe(id);
      expect(res.headers.get("X-Support-Code")).toBe(id.replace(/-/g, "").slice(0, 8));
      expect(res.headers.get("X-Build")).toBe("0123abcd");
    });
  }
});
