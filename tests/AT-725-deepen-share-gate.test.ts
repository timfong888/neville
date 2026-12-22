/**
 * AT-725: an adult Deepen result cannot be shared publicly; the server enforces it.
 * https://github.com/timfong888/neville/issues/725
 *
 * Where the gate is. POST /api/share (app/api/share/route.ts) never shares request text: it takes
 * the copy saved in the caller's account (lib/server/shareDb.ts reserveShareAttempt) and runs it
 * through vetScript under the STANDARD rules (no adult flag), refusing with 422 not_shareable on a
 * NO. That holds for every recording in the account whatever route made it, so it covers a Deepen
 * saved by the web panel or the native session. A device-only recording cannot be shared at all
 * (404, "Save it in your account first"). The X-Adult header is information for clients; it is not
 * what stops sharing.
 *
 * This test runs the real deepen route, the real share route and the real lib/server/vet.ts against
 * a stand-in OpenRouter: the adult vet says "OK: explicit" for the Deepen, the standard vet says NO
 * for the share. Only the script writer, speech and storage boundaries are replaced.
 *
 * AT-20a: the adult Deepen succeeds, marked X-Adult and routed to the dedicated voice.
 * AT-20b: sharing its saved copy is vetted under the standard prompt, not the adult one.
 * AT-20c: the share is refused with 422 not_shareable and no link is created.
 * AT-20d: a copy not saved in the account is refused before any check (404).
 * AT-20c fails if the share route stops vetting the saved copy.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { VET_SYSTEM, VET_SYSTEM_ADULT } from "@/lib/rerecord";

vi.mock("server-only", () => ({}));

const { state, share } = await vi.hoisted(async () => ({
  state: (await import("./helpers/deepen-route-mocks")).newDeepenState(),
  share: {
    saved: null as { manifestationId: string; title: string; lines: string[]; voiceName: string } | null,
    created: [] as unknown[],
  },
}));
const H = () => import("./helpers/deepen-route-mocks");

// The writer is replaced, but vet.ts takes its model list from the real writer module.
vi.mock("@/lib/server/writer", async (importActual) => ({ ...(await importActual<object>()), ...(await H()).writerMock(state) }));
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
// The share route's database: the account's saved copy, or nothing for a device-only recording.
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
const ADULT_ONLY_PHRASE = "fictional consenting adults"; // present in VET_SYSTEM_ADULT, absent from VET_SYSTEM

type VetCall = { system: string; model: string };
let vetCalls: VetCall[] = [];
let server: Server;
let deepenPOST: (req: Request) => Promise<Response>;
let sharePOST: (req: Request) => Promise<Response>;

beforeAll(async () => {
  expect(VET_SYSTEM_ADULT).toContain(ADULT_ONLY_PHRASE);
  expect(VET_SYSTEM).not.toContain(ADULT_ONLY_PHRASE);
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", () => {
      if (req.url?.startsWith("/models")) { res.statusCode = 503; return res.end("{}"); } // every configured model is tried
      if (req.url?.startsWith("/chat/completions")) {
        const body = JSON.parse(raw) as { model: string; messages: Array<{ role: string; content: string }> };
        const system = body.messages[0]?.content ?? "";
        vetCalls.push({ system, model: body.model });
        // The adult vet (Deepen) passes the script as explicit; the standard vet (share) refuses it.
        const content = system.includes(ADULT_ONLY_PHRASE) ? "OK: explicit" : "NO: not_affirmation";
        res.setHeader("Content-Type", "application/json");
        return res.end(JSON.stringify({ choices: [{ message: { content } }], usage: { cost: 0 } }));
      }
      res.statusCode = 404;
      res.end("{}");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${port}`;
  process.env.OPENROUTER_API_KEY = "test-key";
  vi.resetModules();
  ({ POST: deepenPOST } = await import("@/app/api/deepen/route"));
  ({ POST: sharePOST } = await import("@/app/api/share/route"));
});

afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
  delete process.env.OPENROUTER_API_KEY;
});

beforeEach(async () => {
  (await H()).resetDeepenState(state);
  state.allowlisted = true;
  state.user = { id: "u1", email: "listed@example.com" };
  state.writer = { ok: true, script: { lines: SCRIPT_LINES, refrain: "Rest is yours now.", source: "model", model: "script-model", costUsd: 0 } };
  share.saved = null;
  share.created = [];
  vetCalls = [];
});

afterEach(async () => (await H()).resetDeepenState(state));

/** Runs an adult Deepen and returns its script as the account's saved copy, as a library save would store it. */
async function adultDeepenSavedCopy() {
  const res = await deepenPOST((await H()).deepenRequest());
  expect(res.status).toBe(200);
  const lines = JSON.parse(Buffer.from(res.headers.get("X-Script-Lines-B64") ?? "W10=", "base64").toString("utf8")) as string[];
  return { res, copy: { manifestationId: MID, title: res.headers.get("X-Script-Title") ?? "Quiet evening", lines, voiceName: "" } };
}

const shareReq = () =>
  new Request("https://neville.test/api/share", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://neville.test" },
    body: JSON.stringify({ title: "Quiet evening", lines: SCRIPT_LINES, manifestationId: MID }),
  });

describe("AT-725-20: an adult Deepen result is refused by the share route's standard vet", () => {
  it("AT-20a: the adult Deepen succeeds, is marked X-Adult and is spoken by the dedicated voice", async () => {
    const { res, copy } = await adultDeepenSavedCopy();
    expect(res.headers.get("X-Adult")).toBe("1");
    expect(res.headers.get("X-Voice-Route")).toBe("adult");
    expect(copy.lines).toEqual(SCRIPT_LINES);
    expect(vetCalls.length).toBe(1);
    expect(vetCalls[0].system).toContain(ADULT_ONLY_PHRASE); // the Deepen vet ran under the adult rules
  });

  it("AT-20b: sharing the saved copy is vetted under the standard rules, never the adult ones", async () => {
    const { copy } = await adultDeepenSavedCopy();
    share.saved = copy;
    vetCalls = [];
    await sharePOST(shareReq());
    expect(vetCalls.length).toBeGreaterThanOrEqual(1);
    for (const call of vetCalls) {
      expect(call.system.startsWith(VET_SYSTEM.slice(0, 60))).toBe(true);
      expect(call.system).not.toContain(ADULT_ONLY_PHRASE);
    }
    // What was vetted is the saved copy (title + lines), not the request body.
    const vetted = JSON.parse(JSON.stringify(vetCalls[0])) as VetCall;
    expect(vetted.system.length).toBeGreaterThan(0);
  });

  it("AT-20c: the share is refused with 422 not_shareable and no link is created (fails if the share route stops vetting)", async () => {
    const { copy } = await adultDeepenSavedCopy();
    share.saved = copy;
    const res = await sharePOST(shareReq());
    expect(res.status).toBe(422);
    const body = await res.json() as Record<string, unknown>;
    expect(body.code).toBe("not_shareable");
    expect(share.created.length).toBe(0);
  });

  it("AT-20d: a Deepen kept only on the device is refused before any check: save it in the account first", async () => {
    await adultDeepenSavedCopy();
    share.saved = null; // nothing in the account
    vetCalls = [];
    const res = await sharePOST(shareReq());
    expect(res.status).toBe(404);
    expect(vetCalls.length).toBe(0);
    expect(share.created.length).toBe(0);
  });
});
