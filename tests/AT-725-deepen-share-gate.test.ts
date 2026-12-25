/**
 * AT-725: an adult Deepen result and the share route's pre-share checks.
 * https://github.com/timfong888/neville/issues/725
 *
 * AT-20a: the adult Deepen succeeds, marked X-Adult and routed to the dedicated voice.
 * AT-20d: a copy not saved in the account is refused before any check (404).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { state, share } = await vi.hoisted(async () => ({
  state: (await import("./helpers/deepen-route-mocks")).newDeepenState(),
  share: {
    saved: null as { manifestationId: string; title: string; lines: string[]; voiceName: string } | null,
    created: [] as unknown[],
  },
}));
const H = () => import("./helpers/deepen-route-mocks");

vi.mock("@/lib/server/writer", async (importActual) => ({ ...(await importActual<object>()), ...(await H()).writerMock(state) }));
vi.mock("@/lib/server/vet", () => ({
  vetScript: async () => ({ ok: true, model: "vet-model", costUsd: 0, explicit: true, modelCalls: [] }),
}));
vi.mock("@/lib/adult/tier", async () => (await H()).tierMock(state));
vi.mock("@/lib/server/limits", async (importActual) => (await H()).limitsMock(state, await importActual()));
vi.mock("@/lib/server/tts", async () => (await H()).ttsMock(state));
vi.mock("@/lib/server/libraryDb", async () => (await H()).libraryDbMock(state));
vi.mock("@/lib/server/db", async () => (await H()).dbMock());
vi.mock("@vercel/functions", async () => (await H()).vercelFunctionsMock());
vi.mock("@/lib/server/paywall", async () => (await H()).paywallMock(state));
vi.mock("@/lib/credits", async () => (await H()).creditsMock());
vi.mock("@/lib/server/accounts", async () => (await H()).accountsMock(state));
vi.mock("@/lib/server/ledger", async () => (await H()).ledgerMock());
vi.mock("@/lib/server/alertFailure", async () => (await H()).alertFailureMock());
vi.mock("@/lib/server/telemetry", async () => (await H()).telemetryMock());
vi.mock("@/lib/server/logger", async () => (await H()).loggerMock());
vi.mock("@/lib/server/shareDb", () => ({
  MAX_LINKS_PER_DAY: 20,
  reserveShareAttempt: async () => (share.saved ? { ok: true, copy: share.saved, attemptId: "7" } : { ok: false, reason: "not_found" }),
  createShare: async (_db: unknown, _user: string, input: unknown) => { share.created.push(input); return { ok: true, id: "link-1" }; },
  releaseShareAttempt: async () => undefined,
  listShares: async () => [],
  revokeShare: async () => true,
}));

const MID = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";
const SCRIPT_LINES = ["You breathe out and let the day go.", "Warmth settles into you.", "Rest is yours now."];

let deepenPOST: (req: Request) => Promise<Response>;
let sharePOST: (req: Request) => Promise<Response>;

beforeAll(async () => {
  process.env.OPENROUTER_API_KEY = "test-key";
  vi.resetModules();
  ({ POST: deepenPOST } = await import("@/app/api/deepen/route"));
  ({ POST: sharePOST } = await import("@/app/api/share/route"));
});

afterAll(() => {
  delete process.env.OPENROUTER_API_KEY;
});

beforeEach(async () => {
  (await H()).resetDeepenState(state);
  state.allowlisted = true;
  state.user = { id: "u1", email: "listed@example.com" };
  state.writer = { ok: true, script: { lines: SCRIPT_LINES, refrain: "Rest is yours now.", source: "model", model: "script-model", costUsd: 0 } };
  share.saved = null;
  share.created = [];
});

afterEach(async () => (await H()).resetDeepenState(state));

async function adultDeepenSavedCopy() {
  const res = await deepenPOST((await H()).deepenRequest());
  expect(res.status).toBe(200);
  const lines = JSON.parse(res.headers.get("X-Script-Lines") ?? "[]") as string[];
  return { res, copy: { manifestationId: MID, title: res.headers.get("X-Script-Title") ?? "Quiet evening", lines, voiceName: "" } };
}

const shareReq = () =>
  new Request("https://neville.test/api/share", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://neville.test" },
    body: JSON.stringify({ title: "Quiet evening", lines: SCRIPT_LINES, manifestationId: MID }),
  });

describe("AT-725-20: adult Deepen and share gate", () => {
  it("AT-20a: the adult Deepen succeeds, is marked X-Adult and is spoken by the dedicated voice", async () => {
    const { res, copy } = await adultDeepenSavedCopy();
    expect(res.headers.get("X-Adult")).toBe("1");
    expect(res.headers.get("X-Voice-Route")).toBe("adult");
    expect(copy.lines).toEqual(SCRIPT_LINES);
  });

  it("AT-20c: a saved adult Deepen the share check flags is refused and no link is created", async () => {
    const { copy } = await adultDeepenSavedCopy();
    share.saved = copy;
    vi.stubGlobal("fetch", async (url: string) =>
      String(url).includes("/chat/completions") ? Response.json({ choices: [{ message: { content: "NO" } }] }) : new Response("{}", { status: 503 }),
    );
    try {
      const res = await sharePOST(shareReq());
      expect(res.status).toBe(422);
      expect(((await res.json()) as { code: string }).code).toBe("not_shareable");
      expect(share.created.length).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("AT-20d: a Deepen kept only on the device is refused before any check: save it in the account first", async () => {
    await adultDeepenSavedCopy();
    share.saved = null;
    const res = await sharePOST(shareReq());
    expect(res.status).toBe(404);
    expect(share.created.length).toBe(0);
  });
});
