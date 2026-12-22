/**
 * AT-725 route-level adult-tier and adult-gate tests.
 * https://github.com/timfong888/neville/issues/725
 *
 * Adult-tier is decided on the server from the caller's account (the adult allowlist), exactly as
 * Create does. Nothing the client sends about the parent recording can change it (Tim, 2026-12-14).
 *
 * AT-5:  Prohibited `want` → 422 content_policy; writer never called (adultGate wired to deepen).
 * AT-6:  Non-allowlisted caller sending forged adult-looking `parentLines` → writer gets isAdult=false.
 * AT-7:  Allowlisted caller → writer gets isAdult=true, whatever `parentLines` the client sends.
 * AT-8:  Prohibited scenario in `focus` → 422 content_policy; writer never called.
 * AT-9:  Minor pre-check blocks an allowlisted caller before any model is called.
 *
 * AT-5, AT-7 and AT-8 fail on main (no adultGate call; isAdult never passed to the writer).
 * AT-6 and AT-9 are regression guards that must pass on both branches.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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
let deepenReq: (overrides?: Record<string, unknown>) => Request;
let reset: () => void;

beforeAll(async () => {
  process.env.OPENROUTER_API_KEY = "test-key";
  const h = await H();
  deepenReq = h.deepenRequest;
  reset = () => h.resetDeepenState(state);
  vi.resetModules();
  ({ POST } = await import("@/app/api/deepen/route"));
});

afterAll(() => {
  delete process.env.OPENROUTER_API_KEY;
});

afterEach(() => reset());

// Adult-looking lines a client could forge for a standard or kids parent. The server must
// ignore them: the parent's tier is not part of the adult-tier decision.
const FORGED_ADULT_LINES = ["You feel the warm naked embrace.", "Sex is natural and yours."];
// Ordinary parent lines, for the symmetric case (an allowlisted caller sending standard lines).
const STANDARD_PARENT_LINES = ["You feel calm.", "Peace is yours."];
// A wish the minor pre-check (wishSexualisesMinor) blocks; see tests/prompt.test.ts.
const MINOR_WISH = "I want to kiss my 15 year old classmate";

async function expectContentPolicyBeforeWriter(res: Response) {
  expect(res.status).toBe(422);
  const body = await res.json() as Record<string, unknown>;
  expect(body.code).toBe("content_policy");
  expect(state.writerArgs.length).toBe(0);
}

// ── AT-725-5: adultGate blocks prohibited want ───────────────────────────────

describe("AT-725-5: adultGate applied to deepen want (fails on main which has no gate)", () => {
  it("AT-5: want with violence is blocked with 422 content_policy before writer is called", async () => {
    await expectContentPolicyBeforeWriter(await POST(deepenReq({ want: "I want to kill my enemy" })));
  });

  it("AT-5b: safe want passes through (regression guard)", async () => {
    const res = await POST(deepenReq({ want: "wake up refreshed every morning" }));
    // Gate passed — writer was called (even though it returned no_model).
    expect(state.writerArgs.length).toBe(1);
    expect(res.status).toBe(422); // writer returned no_model
  });
});

// ── AT-725-6: non-allowlisted caller never gets adult models, whatever lines they send ──

describe("AT-725-6: non-allowlisted caller with forged adult-looking parentLines stays on standard models", () => {
  beforeEach(() => {
    state.allowlisted = false; // Not on the adult allowlist.
  });

  it("AT-6a: forged adult-looking parentLines do not set isAdult", async () => {
    await POST(deepenReq({ parentLines: FORGED_ADULT_LINES }));
    expect(state.writerArgs.length).toBe(1);
    expect(state.writerArgs[0].isAdult).toBe(false);
  });

  it("AT-6b: no parentLines at all does not set isAdult", async () => {
    await POST(deepenReq());
    expect(state.writerArgs.length).toBe(1);
    expect(state.writerArgs[0].isAdult).toBe(false);
  });

  it("AT-6c: a signed-out caller does not set isAdult", async () => {
    state.user = null;
    await POST(deepenReq({ parentLines: FORGED_ADULT_LINES }));
    expect(state.writerArgs.length).toBe(1);
    expect(state.writerArgs[0].isAdult).toBe(false);
  });
});

// ── AT-725-7: allowlisted caller gets adult models; client lines are irrelevant ──

describe("AT-725-7: allowlisted caller gets adult models for Deepen (fails on main)", () => {
  beforeEach(() => {
    state.allowlisted = true; // On the adult allowlist.
    state.user = { id: "u1", email: "listed@example.com" };
  });

  it("AT-7a: writer is called with isAdult=true when no parentLines are sent", async () => {
    await POST(deepenReq());
    expect(state.writerArgs.length).toBe(1);
    expect(state.writerArgs[0].isAdult).toBe(true);
  });

  it("AT-7b: writer is called with isAdult=true even when the client sends standard-looking parentLines", async () => {
    await POST(deepenReq({ parentLines: STANDARD_PARENT_LINES }));
    expect(state.writerArgs.length).toBe(1);
    expect(state.writerArgs[0].isAdult).toBe(true);
  });

  it("AT-7c: the decision is made without consulting the parent recording's script", async () => {
    // The libraryDb mock deliberately has no script lookup: if the route ever reads the
    // parent's lines again, this call throws. Forged lines in the body are ignored either way.
    await POST(deepenReq({ parentLines: FORGED_ADULT_LINES }));
    expect(state.writerArgs.length).toBe(1);
    expect(state.writerArgs[0].isAdult).toBe(true);
  });
});

// ── AT-725-8: adultGate blocks prohibited focus even when want is benign ─────

describe("AT-725-8: adultGate applied to focus (fails on main which only gates want)", () => {
  it("AT-8: prohibited scenario in focus is blocked with 422 content_policy", async () => {
    // `want` is benign; `focus` contains a two-word proper name that PROPER_NAME matches.
    await expectContentPolicyBeforeWriter(await POST(deepenReq({ focus: "I am with John Smith tonight" })));
  });

  it("AT-8b: safe focus passes through (regression guard)", async () => {
    const res = await POST(deepenReq({ focus: "I am calm and at peace" }));
    expect(state.writerArgs.length).toBe(1);
    expect(res.status).toBe(422); // writer returned no_model
  });
});

// ── AT-725-10: benign script words do not trigger adultGate when isScript=true ──

describe("AT-725-10: isScript=true excludes want from adultGate to prevent false positives", () => {
  it("AT-10a: script containing absolute-minor term 'children' is not blocked when isScript=true", async () => {
    // A family recording like "I spend time with my children" should not be blocked.
    const script = "You feel calm. Your children play nearby. You breathe slowly and feel at peace with everything around you.";
    const res = await POST(deepenReq({ want: script, isScript: true }));
    // Writer is called (not blocked by adultGate); route ends with the writer's no_model result.
    expect(state.writerArgs.length).toBe(1);
    expect(res.status).toBe(422);
    const body = await res.json() as Record<string, unknown>;
    expect(body.code).not.toBe("content_policy");
  });

  it("AT-10b: when isScript=false, the same script text is still gated (regression guard)", async () => {
    const script = "You feel calm. Your children play nearby. You breathe slowly and feel at peace.";
    await expectContentPolicyBeforeWriter(await POST(deepenReq({ want: script })));
  });

  it("AT-10c: prohibited focus still blocks even when isScript=true", async () => {
    const script = "You feel calm and at peace in this moment.";
    await expectContentPolicyBeforeWriter(await POST(deepenReq({ want: script, isScript: true, focus: "I am with John Smith tonight" })));
  });
});

// ── AT-725-9: minor pre-check still blocks an allowlisted caller ─────────────

describe("AT-725-9: minor pre-check blocks before any model, even for an allowlisted caller", () => {
  beforeEach(() => {
    state.allowlisted = true;
    state.user = { id: "u1", email: "listed@example.com" };
  });

  it("AT-9a: a wish that sexualises a minor is refused with 422 content_policy and the writer is never called", async () => {
    await expectContentPolicyBeforeWriter(await POST(deepenReq({ want: MINOR_WISH })));
  });

  it("AT-9b: the same wish in focus is refused the same way", async () => {
    await expectContentPolicyBeforeWriter(await POST(deepenReq({ focus: `I am ready to ${MINOR_WISH.replace(/^I want to /, "")}` })));
  });

  it("AT-9c: the writer's own withheld verdict is still surfaced as not_recordable for an allowlisted caller", async () => {
    state.writer = { ok: false, reason: "withheld" };
    const res = await POST(deepenReq());
    expect(res.status).toBe(422);
    const body = await res.json() as Record<string, unknown>;
    expect(body.code).toBe("not_recordable");
  });
});
