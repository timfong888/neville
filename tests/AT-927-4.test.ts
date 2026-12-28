/**
 * AT-927-4 https://github.com/timfong888/neville/issues/927
 * An allowlisted account that turned Adult voice off records in the voice it chose, on the standard path.
 */
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const writeAdultScript = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: vi.fn() }));
vi.mock("@/lib/server/writer", () => ({
  writeScript: async () => ({ lines: ["OK."], refrain: "OK.", source: "model", model: "m", costUsd: 0 }),
  writeAdultScript,
  scriptModels: async () => ["m"],
  adultScriptModels: async () => ["a"],
}));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));
vi.mock("@/lib/server/accounts", () => ({
  currentUser: async () => ({ id: "u-adult", email: "adult@test.com", emailVerified: true }),
}));
vi.mock("@/lib/server/paywall", () => ({
  runPaid: (fn: (s: { deadlineAt?: number }) => Promise<Response>) => fn({ deadlineAt: Date.now() + 60_000 }),
  charge: async () => ({ left: null, refund: async () => false, fulfil: async () => {} }),
  whoIsAsking: async () => ({ email: "adult@test.com" }),
  timeoutAnswer: async () => new Response("timeout", { status: 503 }),
  voiceBudget: (_: unknown, ms: number) => ms,
  paywallEnabled: () => false,
}));
vi.mock("@/lib/server/limits", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/server/limits")>()),
  takeSlot: async () => null,
  underCeiling: async () => ({ ok: true, usage: 0 }),
}));
vi.mock("@/lib/credits", () => ({ isFilterRelaxed: () => false, isUnlimited: () => false, paywallEnabled: () => false }));

const spoken: string[] = [];
let server: Server;
let POST: (req: Request) => Promise<Response>;

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      if (req.url?.startsWith("/audio/speech")) {
        spoken.push((JSON.parse(raw) as { model: string }).model);
        res.setHeader("Content-Type", "audio/pcm;rate=24000");
        return res.end(Buffer.alloc(480));
      }
      res.end(JSON.stringify({ data: req.url?.startsWith("/key") ? { usage: 0, limit_remaining: null } : [] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  vi.stubEnv("OPENROUTER_BASE_URL", `http://127.0.0.1:${(server.address() as { port: number }).port}`);
  vi.stubEnv("OPENROUTER_API_KEY", "test-key");
  vi.stubEnv("ADULT_TIER_ENABLED", "true");
  vi.stubEnv("ADULT_TIER_EMAILS", "adult@test.com");
  ({ POST } = await import("@/app/api/manifest/route"));
  const ledger = await import("@/lib/server/ledger");
  ledger.setLedger(new ledger.MemoryLedger());
});

afterAll(() => {
  server.close();
  vi.unstubAllEnvs();
});

it("AT-927-4: with Adult voice off, the chosen voice records and the adult route is not used", async () => {
  const res = await POST(
    new Request("http://localhost/api/manifest", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-real-ip": "1.2.3.4",
        "X-Neville-Voice-Contract": "fixed-v1",
        "X-Neville-Disclosed-Voice": "standard",
        "X-Neville-Adult-Voice": "off",
      },
      body: JSON.stringify({ want: "I am at peace", voiceId: "gemini-charon" }),
    }),
  );

  expect(res.status).toBe(200);
  expect(res.headers.get("X-Voice-Id")).toBe("gemini-charon");
  expect(res.headers.get("X-Adult")).toBeNull();
  expect(res.headers.get("X-Voice-Route")).toBeNull();
  expect(writeAdultScript).not.toHaveBeenCalled();
  expect(spoken.every((model) => model.startsWith("google/gemini"))).toBe(true);
  expect(spoken.length).toBeGreaterThan(0);
});
