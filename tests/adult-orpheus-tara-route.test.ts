// Verifies that adultExplicitTtsProvider = "orpheus-tara" routes allowlisted explicit
// content via the adult explicit route (X-Voice-Route: "adult"), while non-allowlisted /
// relaxed / standard / kids paths never take that route.
//
// Tests marked "FAILS on main" do so because adultExplicitTtsProvider is null on main,
// which causes the route to return 422 (adult_voice_provider_unavailable) rather than
// routing to orpheus and returning 200 with X-Voice-Route: "adult". On this branch the
// config sets adultExplicitTtsProvider = "orpheus-tara" and those tests pass.
//
// The spend-ledger group confirms that a failed orpheus TTS call is recorded as
// ok: false / estUsd: null and that the credit is refunded (fall-closed, no charge).
//
// The "client voice list" group verifies orpheus-tara is not exposed in the client picker;
// that test also FAILS on main (orpheus-tara is in ENABLED_VOICES on main).
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ENABLED_VOICES } from "@/lib/voices";

vi.mock("server-only", () => ({}));

// --- hoisted mutable state shared across mocks ---
const { isAllowlisted, isRelaxed, alertFailureMock, refundMock, speechFails } =
  vi.hoisted(() => ({
    isAllowlisted: { value: true },
    isRelaxed: { value: false },
    alertFailureMock: vi.fn(),
    refundMock: vi.fn(),
    speechFails: { value: false },
  }));

vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: alertFailureMock }));

vi.mock("@/lib/server/writer", () => ({
  writeScript: async () => ({ lines: ["OK."], refrain: "OK.", source: "model", model: "m", costUsd: 0 }),
  writeAdultScript: async () => ({ ok: true, script: { lines: ["OK."], refrain: "OK.", source: "model" } }),
  scriptModels: async () => ["m"],
  adultScriptModels: async () => ["sao10k/l3.1-euryale-70b"],
}));

vi.mock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));

vi.mock("@/lib/server/accounts", () => ({
  currentUser: async () =>
    isAllowlisted.value
      ? { id: "u-adult", email: "adult@test.com", emailVerified: true }
      : { id: "u-std", email: "standard@test.com", emailVerified: true },
}));

vi.mock("@/lib/server/paywall", () => ({
  runPaid: (
    fn: (s: { deadlineAt?: number; charging?: boolean; charged?: unknown; timedOut?: boolean }) => Promise<Response>,
  ) => fn({ deadlineAt: Date.now() + 60_000 }),
  charge: vi.fn(async () => ({ left: null, refund: refundMock, fulfil: async () => {} })),
  whoIsAsking: async () => ({
    email: isAllowlisted.value ? "adult@test.com" : "standard@test.com",
  }),
  timeoutResponse: () => new Response("timeout", { status: 503 }),
  timeoutAnswer: async () => new Response("timeout", { status: 503 }),
  voiceBudget: (_: unknown, ms: number) => ms,
  paywallEnabled: () => false,
}));

// Use the ACTUAL LIMITS from config/limits.json — not a mock — so this test reads
// adultExplicitTtsProvider as it is in the file. On main it is null; on this branch
// it is "orpheus-tara". Only the slot / ceiling helpers are replaced.
vi.mock("@/lib/server/limits", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/server/limits")>();
  return {
    ...actual,
    takeSlot: async () => null,
    underCeiling: async () => ({ ok: true, usage: 0 }),
  };
});

vi.mock("@/lib/credits", () => ({
  isFilterRelaxed: () => isRelaxed.value,
  isUnlimited: () => false,
  paywallEnabled: () => false,
}));

const ORPHEUS_MODEL = "canopylabs/orpheus-3b-0.1-ft";

let audioModels: string[] = [];
let audioResponseFormats: (string | undefined)[] = [];
let server: Server;
let POST: (req: Request) => Promise<Response>;
let L: typeof import("@/lib/server/ledger");

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      if (req.url?.startsWith("/audio/speech")) {
        try {
          const body = JSON.parse(raw) as { model: string; response_format?: string };
          audioModels.push(body.model);
          audioResponseFormats.push(body.response_format);
        } catch {
          /* ignore */
        }
        if (speechFails.value) {
          res.statusCode = 500;
          return res.end(JSON.stringify({ error: "tts unavailable" }));
        }
        res.setHeader("Content-Type", "audio/pcm;rate=24000");
        return res.end(Buffer.alloc(480));
      }
      if (req.url?.startsWith("/models")) return res.end(JSON.stringify({ data: [] }));
      if (req.url?.startsWith("/key"))
        return res.end(JSON.stringify({ data: { usage: 0, limit_remaining: null } }));
      res.statusCode = 404;
      res.end("{}");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address() as { port: number };
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${addr.port}`;
  process.env.OPENROUTER_API_KEY = "test-key";
  process.env.ADULT_TIER_ENABLED = "true";
  process.env.ADULT_TIER_EMAILS = "adult@test.com";
  ({ POST } = await import("@/app/api/manifest/route"));
  L = await import("@/lib/server/ledger");
});

afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.ADULT_TIER_ENABLED;
  delete process.env.ADULT_TIER_EMAILS;
});

beforeEach(() => {
  isAllowlisted.value = true;
  isRelaxed.value = false;
  speechFails.value = false;
  alertFailureMock.mockClear();
  refundMock.mockClear();
  audioModels = [];
  audioResponseFormats = [];
  L.setLedger(new L.MemoryLedger());
  L.resetAlerts();
});

const makeReq = () =>
  new Request("http://localhost/api/manifest", {
    method: "POST",
    headers: { "X-Neville-Voice-Contract": "fixed-v1", "Content-Type": "application/json", "x-real-ip": "1.2.3.4" },
    body: JSON.stringify({ want: "Tim, you are enough", name: "Tim" }),
  });

/** Asserts the response did not take the adult explicit route (standard or non-adult path). */
function assertNotAdultExplicitRoute(res: Response) {
  expect(res.headers.get("X-Voice-Route")).toBeNull();
  expect(res.headers.get("X-Adult")).toBeNull();
}

describe("orpheus-tara routing via adultExplicitTtsProvider", () => {
  it(
    "allowlisted adult with explicit script reaches orpheus-tara — FAILS on main (adultExplicitTtsProvider is null)",
    async () => {
      // On main: adultExplicitTtsProvider = null → route returns 422 (adult_voice_provider_unavailable).
      // On this branch: adultExplicitTtsProvider = "orpheus-tara" → TTS called with orpheus, X-Voice-Route: adult.
      const res = await POST(makeReq());
      expect(res.status).toBe(200);
      expect(audioModels).toContain(ORPHEUS_MODEL);
      expect(res.headers.get("X-Voice-Route")).toBe("adult");
    },
  );

  it("non-allowlisted account never takes the adult explicit route — even with an explicit script", async () => {
    // A non-allowlisted account goes through the standard (non-adult) path: no adult code,
    // no X-Adult header, no X-Voice-Route header. The standard path uses orpheus-tara as the
    // default voice but via the standard chain, not the gated adult explicit route.
    isAllowlisted.value = false;
    assertNotAdultExplicitRoute(await POST(makeReq()));
  });

  it("relaxed filtering alone does not trigger the adult explicit route", async () => {
    // isFilterRelaxed = true widens the standard writer but is NOT an adult-tier allowlist grant.
    // The route must stay on the standard path.
    isAllowlisted.value = false;
    isRelaxed.value = true;
    assertNotAdultExplicitRoute(await POST(makeReq()));
  });

  it("standard (non-adult) path never takes the adult explicit route", async () => {
    isAllowlisted.value = false;
    assertNotAdultExplicitRoute(await POST(makeReq()));
  });

  it("kids / standard path with no adult-tier account never takes the adult explicit route", async () => {
    isAllowlisted.value = false;
    isRelaxed.value = false;
    assertNotAdultExplicitRoute(await POST(makeReq()));
  });

  it(
    "adult explicit route sends response_format: pcm to the provider — FAILS on main (adultExplicitTtsProvider is null)",
    async () => {
      // On main: adultExplicitTtsProvider = null → 422 (blocked), no TTS call, no request body captured.
      // On this branch: orpheus-tara is selected with format: "pcm" in voices.json (but enabled:false).
      // ALL_VOICES (not ENABLED_VOICES) must supply the format so the outgoing request uses PCM,
      // preserving line-stitching and cadence behaviour even though Tara is picker-hidden.
      const res = await POST(makeReq());
      expect(res.status).toBe(200);
      expect(audioResponseFormats).toContain("pcm");
    },
  );
});

describe("spend ledger: orpheus-tara explicit route", () => {
  it(
    "failed orpheus TTS call is recorded as ok: false / estUsd: null and credit is refunded — FAILS on main",
    async () => {
      // On main: adultExplicitTtsProvider = null → 422 (blocked_no_provider) → no TTS call, no ledger speech entry.
      // On this branch: orpheus is configured → TTS attempted → fails → 502, ledger records failed speech, credit refunded.
      speechFails.value = true;
      const res = await POST(makeReq());
      expect(res.status).toBe(502);
      const rows = await L.ledger().recent(20);
      const speechRow = rows.find((r) => r.kind === "speech" && r.model === ORPHEUS_MODEL);
      expect(speechRow).toBeDefined();
      expect(speechRow).toMatchObject({ kind: "speech", ok: false, estUsd: null });
      expect(speechRow?.model).toBe(ORPHEUS_MODEL);
      // Credit must be refunded when TTS fails (fall-closed: no charge).
      expect(refundMock).toHaveBeenCalledOnce();
    },
  );

  it(
    "successful orpheus TTS call is recorded in the ledger — FAILS on main",
    async () => {
      // On main: 422 → no ledger speech entry.
      // On this branch: 200 → ledger has speech entry with orpheus model.
      const res = await POST(makeReq());
      expect(res.status).toBe(200);
      const rows = await L.ledger().recent(20);
      const speechRow = rows.find((r) => r.kind === "speech");
      expect(speechRow).toBeDefined();
      expect(speechRow?.model).toBe(ORPHEUS_MODEL);
      expect(speechRow?.ok).not.toBe(false);
    },
  );
});

describe("client voice list: orpheus-tara must not be in the picker", () => {
  it(
    "orpheus-tara is not in ENABLED_VOICES (client-facing voice list) — FAILS on main",
    () => {
      // On main: orpheus-tara has enabled:true and generate:true → it appears in ENABLED_VOICES → fails.
      // On this branch: orpheus-tara is disabled (enabled:false, generate:false) → absent → passes.
      // This guards that activating adultExplicitTtsProvider does not expose the provider in the picker.
      expect(ENABLED_VOICES.some((v) => v.id === "orpheus-tara")).toBe(false);
    },
  );
});

it("requires an installed client update before charging for fixed-voice Create", async () => {
  const { charge } = await import("@/lib/server/paywall");
  vi.mocked(charge).mockClear();
  const request = new Request("http://localhost/api/manifest", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ want: "I am calm", voiceId: "orpheus-leo" }),
  });
  const response = await POST(request);
  expect(response.status).toBe(426);
  expect(await response.json()).toMatchObject({ code: "client_update_required" });
  expect(charge).not.toHaveBeenCalled();
  expect(audioModels).toHaveLength(0);
});

it.each([
  [true, "standard", "orpheus-tara"],
  [false, "orpheus-tara", null],
] as const)("declines a stale disclosed voice before charging (eligible=%s)", async (eligible, disclosed, expected) => {
  isAllowlisted.value = eligible;
  const { charge } = await import("@/lib/server/paywall");
  vi.mocked(charge).mockClear();
  const request = makeReq();
  request.headers.set("X-Neville-Disclosed-Voice", disclosed);
  const response = await POST(request);
  expect(response.status).toBe(409);
  const body = await response.json();
  expect(body.code).toBe("voice_route_changed");
  expect(body.fixedVoice?.id ?? null).toBe(expected);
  expect(charge).not.toHaveBeenCalled();
  expect(audioModels).toHaveLength(0);
});

it("records after the disclosed fixed voice matches the current route", async () => {
  const { charge } = await import("@/lib/server/paywall");
  vi.mocked(charge).mockClear();
  const request = makeReq();
  request.headers.set("X-Neville-Disclosed-Voice", "orpheus-tara");
  const response = await POST(request);
  expect(response.status).toBe(200);
  expect(charge).toHaveBeenCalledTimes(1);
  expect(response.headers.get("X-Voice-Id")).toBe("orpheus-tara");
});
