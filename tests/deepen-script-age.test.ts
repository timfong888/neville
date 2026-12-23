/** A generated Deepen script that states a minor's age is never spoken. */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { state } = await vi.hoisted(async () => ({
  state: (await import("./helpers/deepen-route-mocks")).newDeepenState(),
}));
const H = () => import("./helpers/deepen-route-mocks");

vi.mock("@/lib/server/writer", async () => (await H()).writerMock(state));
vi.mock("@/lib/adult/tier", async () => (await H()).tierMock(state));
vi.mock("@/lib/server/libraryDb", async () => (await H()).libraryDbMock(state));
vi.mock("@/lib/server/db", async () => (await H()).dbMock());
vi.mock("@vercel/functions", async () => (await H()).vercelFunctionsMock());
vi.mock("@/lib/server/paywall", async () => (await H()).paywallMock(state));
vi.mock("@/lib/server/limits", async (importActual) => (await H()).limitsMock(state, await importActual()));
vi.mock("@/lib/credits", async () => (await H()).creditsMock());
vi.mock("@/lib/server/accounts", async () => (await H()).accountsMock(state));
vi.mock("@/lib/server/tts", async () => (await H()).ttsMock(state));
vi.mock("@/lib/server/ledger", async () => (await H()).ledgerMock());
vi.mock("@/lib/server/alertFailure", async () => (await H()).alertFailureMock());
vi.mock("@/lib/server/telemetry", async () => (await H()).telemetryMock());
vi.mock("@/lib/server/logger", async () => (await H()).loggerMock());

let POST: (req: Request) => Promise<Response>;
beforeAll(async () => {
  process.env.OPENROUTER_API_KEY = "test-key";
  vi.resetModules();
  ({ POST } = await import("@/app/api/deepen/route"));
});
afterAll(() => { delete process.env.OPENROUTER_API_KEY; });
afterEach(async () => (await H()).resetDeepenState(state));

const writes = (lines: string[]) => {
  state.writer = { ok: true, script: { lines, refrain: "Calm.", source: "model", model: "m", costUsd: 0.01 } };
};

describe.each([["standard", false], ["adult", true]])("deepen %s writer output", (_tier, adult) => {
  const signIn = () => {
    state.allowlisted = adult;
    state.user = { id: "u1", email: "listed@example.com" };
  };

  it.each<[string, string[]]>([
    ["on one line", ["You are calm.", "She is a sixteen year old."]],
    ["past line 60", [...Array.from({ length: 70 }, () => "You are calm."), "He is sixteen years old."]],
  ])("is refused before any voice call when the age is %s", async (_label, lines) => {
    signIn();
    writes(lines);
    const res = await POST((await H()).deepenRequest());
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body).toMatchObject({ code: "content_policy", creditReturned: true });
    expect(body.lines).toBeUndefined();
    expect(state.synthCalls).toHaveLength(0);
  });

  it("is spoken when it is a normal adult script", async () => {
    signIn();
    writes(["You are calm.", "You are twenty five years old and at peace."]);
    expect((await POST((await H()).deepenRequest())).status).toBe(200);
    expect(state.synthCalls).toHaveLength(1);
  });
});
