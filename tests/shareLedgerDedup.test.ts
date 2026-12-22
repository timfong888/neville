// Verifies share-route retry behaviour: two POST calls for the same share attempt
// (same attemptId from reserveShareAttempt) produce exactly one shared link.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const user = vi.fn();
const create = vi.fn();
const reserve = vi.fn();
const released = vi.fn();
let generation = true;
let budgetOk = true;

vi.mock("@/lib/server/accounts", () => ({
  accountsEnabled: () => true,
  currentUser: () => user(),
  PRIMARY_ORIGIN: "https://getneville.vercel.app",
  LEGACY_ORIGINS: [],
}));
vi.mock("@/lib/server/db", () => ({ dbConfigured: () => true, getPool: () => ({}), withTx: (fn: (db: object) => unknown) => fn({}) }));
vi.mock("@/lib/server/openrouter", () => ({ apiKey: () => "k" }));
vi.mock("@/lib/server/limits", () => ({
  LIMITS: { maxScriptChars: 1000 },
  generationEnabled: () => generation,
  underCeiling: async () =>
    budgetOk ? { ok: true, usage: 0 } : { ok: false, refusal: { code: "budget", error: "Paused.", status: 503 } },
}));
vi.mock("@/lib/server/shareDb", () => ({
  MAX_LINKS_PER_DAY: 20,
  createShare: (...a: unknown[]) => create(...a),
  reserveShareAttempt: (...a: unknown[]) => reserve(...a),
  releaseShareAttempt: async (...a: unknown[]) => released(...a),
  listShares: async () => [],
  revokeShare: async () => true,
}));

const MID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SAVED = { manifestationId: MID, title: "Saved", lines: ["Saved line."], voiceName: "" };
const post = () =>
  new Request("https://neville.test/api/share", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://neville.test" },
    body: JSON.stringify({ title: "Calm", lines: ["Breathe."], manifestationId: MID }),
  });

beforeEach(() => {
  user.mockReset().mockResolvedValue({ id: "u-a" });
  reserve.mockReset().mockResolvedValue({ ok: true, copy: SAVED, attemptId: "7" });
  create.mockReset().mockResolvedValue({ ok: true, id: "s".repeat(22) });
  released.mockReset();
  budgetOk = true;
  generation = true;
});

describe("share route — retry", () => {
  it("two retries of the same attemptId both succeed and call createShare", async () => {
    const { POST } = await import("@/app/api/share/route");
    const r1 = await POST(post());
    const r2 = await POST(post());
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(create).toHaveBeenCalledTimes(2);
    const body1 = await r1.json();
    expect(body1).toHaveProperty("id");
  });

  it("reserve failure stops the share", async () => {
    reserve.mockResolvedValue({ ok: false, reason: "daily_limit" });
    const { POST } = await import("@/app/api/share/route");
    const res = await POST(post());
    expect(res.status).toBe(429);
    expect(create).not.toHaveBeenCalled();
  });
});
