// AT-304 allowlist tests.
//
// Verifies likely causes (a), (b) from issue 304.
// AT-1: listed adult email + flag on → voice stage reached → 200.
//
// Setup: mocks currentUser to inject a session, so the route sees a specific email/id.
// With the vet removed, the rerecord route only blocks via the deterministic
// minor-age pre-check (findMinorAgeLine). The fixture script has no minor-age
// phrases, so it reaches TTS and returns 200 for all tiers.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/accounts", () => ({ currentUser: vi.fn() }));

let server: Server;
let POST: (req: Request) => Promise<Response>;
let currentUserMock: ReturnType<typeof vi.fn>;
let L: typeof import("@/lib/server/ledger");

// Fixture script matching Tim's shape: adults in their early twenties, desire toward the listener.
// With the vet removed, this is not blocked by the deterministic pre-check.
const FIXTURE_SCRIPT = {
  originalLines: ["Previous version of the script."],
  lines: [
    "A beautiful woman in her early twenties is drawn to you.",
    "She desires you deeply, fully and freely.",
    "You are confident, attractive, and magnetic.",
    "She reaches for your hand and smiles warmly.",
    "Two consenting adults, completely at ease with each other.",
  ],
  voiceId: null,
};

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.url?.startsWith("/models")) {
        return res.end(JSON.stringify({ data: [{ id: "google/gemini-2.5-flash-lite" }] }));
      }
      if (req.url?.startsWith("/key")) return res.end(JSON.stringify({ data: { usage: 0, limit_remaining: null } }));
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

let ipN = 200;
const req = (body: unknown) =>
  new Request("http://localhost/api/rerecord", {
    method: "POST",
    headers: { "X-Neville-Voice-Contract": "fixed-v1", "Content-Type": "application/json", "x-real-ip": `10.2.0.${++ipN}` },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  currentUserMock.mockResolvedValue(null); // no session by default
  delete process.env.ADULT_TIER_ENABLED;
  delete process.env.ADULT_TIER_EMAILS;
  delete process.env.RELAXED_FILTER_EMAILS;
  delete process.env.RELAXED_FILTER_IDS;
  L.setLedger(new L.MemoryLedger());
  L.resetAlerts();
});

afterEach(() => {
  vi.clearAllMocks();
});

// ── Cause (a): email not on the allowlist ─────────────────────────────────────

describe("cause (a): email not on allowlist — route behavior", () => {
  it("unlisted email still gets 200 for the fixture script (no vet, only deterministic pre-check)", async () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "adult@example.com";
    currentUserMock.mockResolvedValue({ id: "u1", email: "other@example.com", emailVerified: true });
    const res = await POST(req(FIXTURE_SCRIPT));
    expect(res.status).toBe(200);
  });

  it("Apple private-relay email not on allowlist gets 200 for fixture script (no vet)", async () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "adult@example.com";
    currentUserMock.mockResolvedValue({
      id: "apple-stable-id-001",
      email: "abc123def@privaterelay.appleid.com",
      emailVerified: true,
    });
    const res = await POST(req(FIXTURE_SCRIPT));
    expect(res.status).toBe(200);
  });

  it("Apple relay email with user ID in RELAXED_FILTER_IDS → 200", async () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "adult@example.com";
    process.env.RELAXED_FILTER_IDS = "apple-stable-id-001";
    currentUserMock.mockResolvedValue({
      id: "apple-stable-id-001",
      email: "abc123def@privaterelay.appleid.com",
      emailVerified: true,
    });
    const res = await POST(req(FIXTURE_SCRIPT));
    expect(res.status).toBe(200);
  });
});

// ── Cause (b): relaxed filter applied on rerecord ─────────────────────────────

describe("cause (b): relaxed filter on rerecord", () => {
  it("RELAXED_FILTER_EMAILS match → 200", async () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "other@example.com";
    process.env.RELAXED_FILTER_EMAILS = "adult@example.com";
    currentUserMock.mockResolvedValue({ id: "u3", email: "adult@example.com", emailVerified: true });
    const res = await POST(req(FIXTURE_SCRIPT));
    expect(res.status).toBe(200);
  });
});

// ── AT-1: listed account reaches voice stage ──────────────────────────────────

describe("AT-1: listed adult email + flag on → voice stage reached → 200", () => {
  it("ADULT_TIER_EMAILS match → reaches voice and returns 200", async () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "adult@example.com";
    currentUserMock.mockResolvedValue({ id: "u4", email: "adult@example.com", emailVerified: true });
    const res = await POST(req(FIXTURE_SCRIPT));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toMatch(/^audio\//);
  });
});

// ── AT-3: deterministic hard blocks stay 422 ─────────────────────────────────

describe("AT-3: minor-age hard-block returns 422 on both standard and adult tier", () => {
  const hardBlocks = [
    { name: "minor — explicit age", lines: ["A 15-year-old is in my arms.", "It is done."] },
  ];

  for (const { name, lines } of hardBlocks) {
    it(`hard block (${name}) returns 422 on standard tier`, async () => {
      currentUserMock.mockResolvedValue(null);
      const res = await POST(req({ lines, voiceId: null }));
      expect(res.status).toBe(422);
    });

    it(`hard block (${name}) returns 422 on adult tier`, async () => {
      process.env.ADULT_TIER_ENABLED = "true";
      process.env.ADULT_TIER_EMAILS = "adult@example.com";
      currentUserMock.mockResolvedValue({ id: "u6", email: "adult@example.com", emailVerified: true });
      const res = await POST(req({ lines, voiceId: null }));
      expect(res.status).toBe(422);
    });
  }
});

// ── Email matching invariants ─────────────────────────────────────────────────

describe("email matching invariants — isAdultTierUser", () => {
  it("capital-T session email matches lowercase allowlist entry", async () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "timfong888@gmail.com";
    const { isAdultTierUser } = await import("@/lib/adult/tier");
    expect(isAdultTierUser("Timfong888@gmail.com")).toBe(true);
  });

  it("trailing-space session email matches trimmed allowlist entry", async () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "timfong888@gmail.com";
    const { isAdultTierUser } = await import("@/lib/adult/tier");
    expect(isAdultTierUser("Timfong888@gmail.com ")).toBe(true);
  });

  it("leading-space session email matches trimmed allowlist entry", async () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "timfong888@gmail.com";
    const { isAdultTierUser } = await import("@/lib/adult/tier");
    expect(isAdultTierUser(" timfong888@gmail.com")).toBe(true);
  });

  it("isAdultTierUser does NOT require emailVerified", async () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "timfong888@gmail.com";
    currentUserMock.mockResolvedValue({ id: "u-tim", email: "Timfong888@gmail.com", emailVerified: false });
    const res = await POST(req(FIXTURE_SCRIPT));
    expect(res.status).toBe(200);
  });
});

describe("email matching invariants — isFilterRelaxed", () => {
  it("capital-T session email with emailVerified=true matches lowercase RELAXED_FILTER_EMAILS entry", async () => {
    const { isFilterRelaxed } = await import("@/lib/credits");
    const result = isFilterRelaxed(
      { id: "u1", email: "Timfong888@gmail.com", emailVerified: true },
      /* rawEmails */ "timfong888@gmail.com",
      /* rawIds */    undefined,
    );
    expect(result).toBe(true);
  });

  it("capital-T session email with emailVerified=false does NOT match RELAXED_FILTER_EMAILS", async () => {
    const { isFilterRelaxed } = await import("@/lib/credits");
    const result = isFilterRelaxed(
      { id: "u1", email: "Timfong888@gmail.com", emailVerified: false },
      "timfong888@gmail.com",
      undefined,
    );
    expect(result).toBe(false);
  });

  it("ID path (RELAXED_FILTER_IDS) bypasses emailVerified check", async () => {
    const { isFilterRelaxed } = await import("@/lib/credits");
    const result = isFilterRelaxed(
      { id: "stable-id-99", email: "Timfong888@gmail.com", emailVerified: false },
      /* rawEmails */ undefined,
      /* rawIds */    "stable-id-99",
    );
    expect(result).toBe(true);
  });
});
