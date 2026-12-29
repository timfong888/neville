import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type * as Writer from "@/lib/server/writer";
import type { POST as DeepenPost } from "@/app/api/deepen/route";
import type { deepenRequest } from "./helpers/deepen-route-mocks";
import { budgetVerdict } from "@/lib/limits";

vi.mock("server-only", () => ({}));
const { state, alerts, storage, voiceMode, captureEventSpy } = await vi.hoisted(async () => ({
  state: (await import("./helpers/deepen-route-mocks")).newDeepenState(),
  alerts: vi.fn(), storage: vi.fn(), voiceMode: { enabled: false },
  captureEventSpy: vi.fn(),
}));
const H = () => import("./helpers/deepen-route-mocks");
vi.mock("@/lib/server/writer", async (original) => {
  const real = await original<typeof Writer>();
  return { ...real, writeVisualizationScript: (...args: Parameters<typeof real.writeVisualizationScript>) => voiceMode.enabled
    ? Promise.resolve({ ok: true as const, script: { source: "model" as const, lines: ["You feel calm and peaceful."], refrain: "I am calm", model: "test" } })
    : real.writeVisualizationScript(...args) };
});
vi.mock("@/lib/adult/tier", async () => (await H()).tierMock(state));
vi.mock("@/lib/server/libraryDb", async () => (await H()).libraryDbMock(state));
vi.mock("@/lib/server/db", async () => (await H()).dbMock());
vi.mock("@vercel/functions", async () => (await H()).vercelFunctionsMock());
vi.mock("@/lib/server/paywall", async () => (await H()).paywallMock(state));
vi.mock("@/lib/server/limits", async (original) => (await H()).limitsMock(state, await original()));
vi.mock("@/lib/credits", async () => (await H()).creditsMock());
vi.mock("@/lib/server/accounts", async () => ({ ...(await H()).accountsMock(state), storeAudio: storage, reserveAudioKey: storage, reserveGuestAudioKey: storage }));
vi.mock("@/lib/server/tts", async () => (await H()).ttsMock(state));
vi.mock("@/lib/server/ledger", async () => (await H()).ledgerMock());
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: alerts }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: captureEventSpy }));
vi.mock("@/lib/server/logger", () => ({ forAttempt: () => ({ info: () => {}, warn: () => {}, event: (kind: string, fields?: Record<string, unknown>) => captureEventSpy(kind, fields) }) }));
vi.mock("@/lib/server/openrouter", () => ({ OPENROUTER: "https://provider.test", apiKey: () => "test-key" }));

let POST: typeof DeepenPost;
let request: typeof deepenRequest;
let reset: () => void;
beforeAll(async () => {
  const h = await H();
  request = h.deepenRequest;
  reset = () => h.resetDeepenState(state);
  ({ POST } = await import("@/app/api/deepen/route"));
});
afterEach(() => { reset(); alerts.mockClear(); storage.mockClear(); captureEventSpy.mockClear(); voiceMode.enabled = false; vi.unstubAllGlobals(); });

describe("Deepen provider failures", () => {
  it.each([
    ["http", 422, "not_recordable", "writer_refused"],
    ["content_filter", 422, "not_recordable", "writer_refused"],
    ["message_refusal", 422, "not_recordable", "writer_refused"],
    ["timeout", 503, "writer_unavailable", "writer_timeout"],
    ["outage", 503, "writer_unavailable", "writer_error"],
  ] as const)("refunds %s without recording", async (mode, status, code, reason) => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      if (String(input).endsWith("/models")) return Response.json({ data: [] });
      calls++;
      if (mode === "http") return Response.json({ error: { message: "flagged by moderation" } }, { status: 503 });
      if (mode === "content_filter") return Response.json({ choices: [{ finish_reason: "content_filter", message: { content: null } }] });
      if (mode === "message_refusal") return Response.json({ choices: [{ message: { content: null, refusal: "private refusal" } }] });
      if (mode === "timeout") throw new DOMException("timeout", "TimeoutError");
      return Response.json({ error: { message: "Content moderation service is temporarily unavailable" } }, { status: 503 });
    }));
    const res = await POST(request());
    const body = await res.json();
    expect(res.status).toBe(status);
    expect(body).toMatchObject({ code, reason, creditReturned: true });
    expect(body).not.toHaveProperty("lines");
    expect(JSON.stringify(body)).not.toContain("private refusal");
    expect(calls).toBeGreaterThan(0);
    if (reason === "writer_refused") expect(calls).toBe(1);
    expect(state.refunds).toBe(1);
    if (reason === "writer_refused") {
      expect(alerts).not.toHaveBeenCalledWith("script_failed", expect.anything());
      expect(captureEventSpy).toHaveBeenCalledWith("attempt_failed", expect.objectContaining({ route: "deepen", step: "script", reason: "writer_refused" }));
    } else {
      expect(alerts).toHaveBeenCalledWith("script_failed", expect.objectContaining({ route: "deepen", reason }));
    }
    expect(state.synthCalls).toHaveLength(0);
    expect(storage).not.toHaveBeenCalled();
    expect(state.fulfilled).toHaveLength(0);
  });

  it("names the spending limit when the voice provider is out of money (#991)", async () => {
    voiceMode.enabled = true;
    state.speech = { ok: false, status: 402, message: "Insufficient credits" };
    const res = await POST(request());
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({
      code: "budget_spent", reason: "provider_balance", creditReturned: true,
      error: `${budgetVerdict(Infinity, null)!.error} No credit was used.`,
    });
    expect(state.refunds).toBe(1);
  });

  it("refunds voice refusal without exposing the script and reports its reason", async () => {
    voiceMode.enabled = true;
    state.speech = { ok: false, status: 403, message: "refused", refused: true } as typeof state.speech;
    const res = await POST(request());
    const body = await res.json();
    expect(res.status).toBe(422);
    expect(body).toMatchObject({ code: "not_recordable", reason: "voice_refused", creditReturned: true });
    expect(body).not.toHaveProperty("lines");
    expect(res.headers.get("X-Script-Lines")).toBeNull();
    expect(state.refunds).toBe(1);
    expect(state.synthCalls).toHaveLength(1);
    expect(storage).not.toHaveBeenCalled();
    expect(state.fulfilled).toHaveLength(0);
    expect(alerts).not.toHaveBeenCalledWith("voice_failed", expect.anything());
    expect(captureEventSpy).toHaveBeenCalledWith("attempt_failed", expect.objectContaining({ route: "deepen", step: "voice", reason: "voice_refused" }));
  });
});
