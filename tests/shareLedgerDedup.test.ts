// Verifies that two POST calls for the same share attempt (same attemptId)
// produce exactly one ledger entry per model call, not two.
// Uses the real `record` function so the dedup logic in ledger.ts is exercised.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const user = vi.fn();
const create = vi.fn();
const reserve = vi.fn();
const vet = vi.fn();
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
// ledger is NOT mocked — real record + MemoryLedger so dedup logic runs
vi.mock("@/lib/server/vet", () => ({ vetScript: (...a: unknown[]) => vet(...a) }));
vi.mock("@/lib/server/shareDb", () => ({
  MAX_LINKS_PER_DAY: 20,
  createShare: (...a: unknown[]) => create(...a),
  reserveShareAttempt: (...a: unknown[]) => reserve(...a),
  releaseShareAttempt: async (...a: unknown[]) => released(...a),
  listShares: async () => [],
  revokeShare: async () => true,
}));

import { MemoryLedger, setLedger } from "@/lib/server/ledger";

const MID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SAVED = { manifestationId: MID, title: "Saved", lines: ["Saved line."], voiceName: "" };
const post = () =>
  new Request("https://neville.test/api/share", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://neville.test" },
    body: JSON.stringify({ title: "Calm", lines: ["Breathe."], manifestationId: MID }),
  });

let testLedger: MemoryLedger;

beforeEach(() => {
  testLedger = new MemoryLedger();
  setLedger(testLedger); // also clears the in-process dedup set
  user.mockReset().mockResolvedValue({ id: "u-a" });
  reserve.mockReset().mockResolvedValue({ ok: true, copy: SAVED, attemptId: "7" });
  vet.mockReset().mockResolvedValue({
    ok: true,
    modelCalls: [{ model: "m", status: 200, costUsd: 0.0001 }],
  });
  create.mockReset().mockResolvedValue({ ok: true, id: "s".repeat(22) });
  released.mockReset();
  budgetOk = true;
  generation = true;
});

describe("share route — ledger dedup on retry", () => {
  it("two retries of the same attemptId produce one ledger entry per model call", async () => {
    const { POST } = await import("@/app/api/share/route");
    await POST(post());
    await POST(post()); // retry — same attemptId "7" from reserve mock
    const entries = await testLedger.recent(100);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ route: "share", kind: "vet", model: "m", attempt_id: "7" });
  });

  it("two model calls in one attempt each get one entry, not doubled on retry", async () => {
    vet.mockResolvedValue({
      ok: true,
      modelCalls: [
        { model: "model-a", status: 503, costUsd: null },
        { model: "model-b", status: 200, costUsd: 0.0001 },
      ],
    });
    const { POST } = await import("@/app/api/share/route");
    await POST(post());
    await POST(post()); // retry — same attemptId "7"
    const entries = await testLedger.recent(100);
    expect(entries).toHaveLength(2);
    const models = entries.map((e) => e.model);
    expect(models).toContain("model-a");
    expect(models).toContain("model-b");
  });
});
