// #943 (NEV-73): a listener stopped by a recording limit is told which limit it was and
// when, or how, it lifts. Web and iPhone show the server's words, so they are pinned here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import limits from "@/config/limits.json";
import { ApiError } from "@/lib/api/client";
import { makeManifestation } from "@/lib/create";
import { MemoryCounter, type Refusal, budgetVerdict, forgetDenied, takeSlot } from "@/lib/limits";
import { underCeiling } from "@/lib/server/limits";
import { charge, priorAttempt } from "@/lib/server/paywall";

const { withTx, query } = vi.hoisted(() => ({ withTx: vi.fn(), query: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/accounts", () => ({ accountsEnabled: () => true, currentUser: async () => null }));
vi.mock("@/lib/server/db", () => ({ dbConfigured: () => true, getPool: () => ({ query }), withTx }));

beforeEach(() => forgetDenied());
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

async function dailyRefusals() {
  const visitor = new MemoryCounter();
  for (let i = 0; i < limits.perIpPerDay; i++) await takeSlot("one", visitor);
  const day = new MemoryCounter();
  for (let i = 0; i < limits.globalPerDay; i++) await takeSlot(`v${i}`, day);
  const down = { reserve: async () => { throw new Error("down"); }, release: async () => undefined };
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const visitorFull = (await takeSlot("one", visitor)).refusal!;
  const unread = (await takeSlot("other", down)).refusal!;
  // Last: a full day is remembered for a minute and answers for every visitor.
  return { visitor: visitorFull, down: unread, day: (await takeSlot("late", day)).refusal! };
}
const spent = () => budgetVerdict(limits.spendCeilingUsd, null)!;
async function unreadable(): Promise<Refusal> {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));
  const out = await underCeiling("key");
  if (out.ok) throw new Error("expected a refusal");
  return out.refusal;
}

describe("AT-943-1: each recording refusal names its own limit and when it lifts", () => {
  it("the daily limit for one internet address", async () => {
    const { error } = (await dailyRefusals()).visitor;
    expect(error).toContain(`${limits.perIpPerDay} recordings a day`);
    expect(error).toMatch(/internet connection/);
    expect(error).toMatch(/Try again after midnight UTC/);
  });
  it("the daily limit for all listeners", async () => {
    const { error } = (await dailyRefusals()).day;
    expect(error).toContain(`${limits.globalPerDay} recordings a day`);
    expect(error).toMatch(/all listeners/);
    expect(error).toMatch(/Try again after midnight UTC/);
  });
  it("the spending limit, which never promises to lift by itself", () => {
    expect(spent().error).toMatch(/spending limit/);
    expect(spent().error).toMatch(/does not reset by itself/);
    expect(spent().error).not.toMatch(/try again|for now|midnight/i);
  });
  it("a limit that cannot be read says which one, and to try again in a minute", async () => {
    expect((await dailyRefusals()).down.error).toMatch(/today's recording count.*Try again in a minute/);
    expect((await unreadable()).error).toMatch(/spending limit.*Try again in a minute/);
    withTx.mockRejectedValueOnce(new Error("db down"));
    const out = await charge({ enabled: true, user: { id: "u", email: "u@x.test" } as never }, "manifest");
    if (!("response" in out)) throw new Error("expected a refusal");
    expect((await out.response.json()).error).toMatch(/recording balance.*Try again in a minute/);
  });
  it("a request already running is not described as finished, and does not push a second paid try", async () => {
    withTx.mockResolvedValueOnce({ ok: false, duplicate: true, duplicateStatus: "inflight", balance: 1 });
    const out = await charge({ enabled: true, user: { id: "u", email: "u@x.test" } as never }, "manifest", { attemptId: "a" });
    if (!("response" in out)) throw new Error("expected a refusal");
    expect(out.response.status).toBe(409);
    expect((await out.response.json()).error).toMatch(/already being made.*Wait a minute/);
  });
  it.each([
    ["deepen", /Wait 5 minutes, then tap Try again/, /Wait a minute|start a new recording/],
    ["rerecord", /Wait a minute, then tap Try again\. That will not use another recording\./, /start a new/],
  ] as const)("a %s still running asks for the wait and the free retry, never for a new recording", async (action, says, never) => {
    vi.stubEnv("PAYWALL_ENABLED", "true");
    query.mockResolvedValue({ rows: [{ spend_id: "1", fulfilled_at: null, refunded: false, balance: 1, response_meta: null }] });
    const user = { id: "u", email: "u@x.test" } as never;
    const retry = await priorAttempt(user, "a", async () => null, action);
    withTx.mockResolvedValueOnce({ ok: false, duplicate: true, duplicateStatus: "inflight", balance: 1 });
    const raced = await charge({ enabled: true, user }, action, { attemptId: "a" });
    if (!retry || !("response" in raced)) throw new Error("expected two refusals");
    for (const res of [retry, raced.response]) {
      expect(res.status).toBe(409);
      const { code, error } = (await res.json()) as { code: string; error: string };
      expect(code).toBe("attempt_already_used");
      expect(error).toMatch(says);
      expect(error).not.toMatch(never);
    }
  });
  it("no two limits share a message, and all are plain ASCII", async () => {
    const d = await dailyRefusals();
    const all = [d.visitor, d.day, d.down, spent(), await unreadable()].map((r) => r.error);
    expect(new Set(all).size).toBe(all.length);
    for (const e of all) expect(e).toMatch(/^[\x20-\x7e]+$/);
  });
});

describe("AT-943-2: the app shows the server's words unchanged", () => {
  it.each(["visitor", "day"] as const)("%s limit", async (which) => {
    const r = (await dailyRefusals())[which];
    const api = { manifest: async () => { throw new ApiError(r.error, r.status, r.code); } };
    const made = await makeManifestation(api, { want: "I am calm", name: "" }, false);
    expect(made.note).toBe(r.error);
    expect(made.recording).toBeNull();
  });
});
