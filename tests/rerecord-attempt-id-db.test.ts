// #615: a double-tap on re-record debits once. The web screens' own handlers call the real
// POST /api/rerecord over a real ledger (PGlite). https://github.com/timfong888/neville/issues/615
import { PGlite } from "@electric-sql/pglite";
import path from "node:path";
import { CREDITS } from "@/lib/credits";
import React from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error plain .mjs script, no type declarations
import { runMigrations } from "../scripts/migrate-core.mjs";

// @ts-expect-error global flag for react-test-renderer
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const M = {
  id: "m1", title: "Calm", want: "calm", firstName: "Al", lines: ["You are calm."],
  voiceId: "v1", voiceName: "Voice 1", hasAudio: false, createdAt: 1, updatedAt: 1,
};
const LIB = { manifestations: [M], playlists: [] };
const STORE = { updateManifestation: vi.fn(async () => undefined), saveManifestation: vi.fn(async () => undefined) };

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "m1" }), useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("next/link", () => ({ default: () => null }));
vi.mock("@/lib/library/useLibrary", () => ({
  useLibrary: () => ({ lib: LIB, ready: true, store: STORE, error: null, reload: vi.fn() }),
  resolveStore: async () => STORE,
}));
vi.mock("@/app/components/PlaylistPlayer", () => ({ default: () => null }));
vi.mock("@/app/components/SharePanel", () => ({ default: () => null }));
vi.mock("@/app/components/LibraryError", () => ({ default: () => null }));
vi.mock("@/app/components/DeepenPanel", () => ({ DeepenPanel: () => null }));
vi.mock("@/app/components/Onboarding", () => ({ default: () => null }));
vi.mock("server-only", () => ({}));

let pg: PGlite;
let user: { id: string; name: string; email: string; image: null; emailVerified: boolean } | null;
let voiceOk = true;
let underCeilingOk = true;
const synth = vi.fn();
const takeSlot = vi.fn();
const release = vi.fn();

vi.mock("@/lib/server/db", () => ({
  dbConfigured: () => true,
  getPool: () => ({ query: (q: string, p?: unknown[]) => pg.query(q, p) }),
  withTx: <T>(fn: (d: unknown) => Promise<T>) => pg.transaction((t) => fn({ query: (q: string, p?: unknown[]) => t.query(q, p) })),
}));
vi.mock("@/lib/server/accounts", () => ({
  accountsEnabled: () => true,
  currentUser: async () => user,
}));
vi.mock("@/lib/server/openrouter", () => ({ apiKey: () => "k", OPENROUTER: "https://x" }));
vi.mock("@/lib/server/limits", () => ({
  LIMITS: { maxWantChars: 280, adultExplicitTtsProvider: "orpheus-tara", adultTtsCandidates: [{ id: "orpheus-tara", model: "canopylabs/orpheus-3b-0.1-ft", voice: "tara", atomic: false }] },
  generationEnabled: () => true,
  takeSlot: (ip: string) => takeSlot(ip),
  underCeiling: async () => (underCeilingOk ? { ok: true, usage: 0 } : { ok: false, refusal: { status: 503, code: "budget_unknown", error: "Paused." } }),
}));
vi.mock("@/lib/server/vet", () => ({ vetScript: async () => ({ ok: true, model: "m", costUsd: 0, explicit: false, modelCalls: [] }) }));
vi.mock("@/lib/server/tts", () => ({ synthesize: (o: unknown) => synth(o) }));
vi.mock("@/lib/server/ledger", () => ({ record: async () => undefined, estimateSpeech: async () => 0 }));

const call = async (attemptId: string) =>
  (await import("@/app/api/rerecord/route")).POST(
    new Request("https://getneville.vercel.app/api/rerecord", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": "1.2.3.4", "x-attempt-id": attemptId },
      body: JSON.stringify({ lines: ["It is done."] }),
    }),
  );
const balance = async () =>
  Number((await pg.query<{ b: number }>(`select coalesce(sum(delta),0)::int as b from credit_ledger where user_id = 'alice'`)).rows[0].b);
const spends = async () =>
  Number((await pg.query<{ n: number }>(`select count(*)::int as n from credit_ledger where user_id = 'alice' and reason = 'spend'`)).rows[0].n);

beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv("PAYWALL_ENABLED", "true");
  for (const v of ["UNLIMITED_USER_EMAILS", "UNLIMITED_USER_IDS", "RELAXED_FILTER_EMAILS", "RELAXED_FILTER_IDS"]) vi.stubEnv(v, "");
  pg = new PGlite();
  await runMigrations(
    { query: async (t: string, p?: unknown[]) => (p ? pg.query(t, p) : ((await pg.exec(t)).at(-1) ?? { rows: [] })) },
    path.join(process.cwd(), "db", "migrations"),
    () => undefined,
  );
  await pg.query(`insert into "user" (id, name, email, "emailVerified") values ('alice', 'alice', 'alice@x.test', true)`);
  await pg.query(`insert into credit_ledger (user_id, delta, reason, source_id) values ('alice', 5, 'purchase', 'seed')`);
  user = { id: "alice", name: "Alice", email: "alice@x.test", image: null, emailVerified: true };
  voiceOk = true;
  underCeilingOk = true;
  synth.mockReset();
  synth.mockImplementation(async () =>
    voiceOk
      ? { ok: true, audio: new Uint8Array([1, 2, 3]), mime: "audio/wav", sentChars: 10, speedApplied: true, pauseMs: 0 }
      : { ok: false, status: 500, message: "down", sentChars: 5 },
  );
  takeSlot.mockReset();
  takeSlot.mockResolvedValue({ refusal: null, release });
  release.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await pg.close();
});

describe("non-adult voice-only re-recording", () => {
  it.each([false, true])("records the chosen voice and charges one credit (adult account=%s)", async (adultAccount) => {
    vi.stubEnv("ADULT_TIER_ENABLED", "true");
    vi.stubEnv("ADULT_TIER_EMAILS", adultAccount ? "alice@x.test" : "someone-else@x.test");
    const { POST } = await import("@/app/api/rerecord/route");
    const response = await POST(new Request("https://getneville.vercel.app/api/rerecord", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": "1.2.3.4" },
      body: JSON.stringify({
        lines: ["You are calm."], originalLines: ["You are calm."], hadRecording: true,
        originalVoiceId: "gemini-achernar", voiceId: "gemini-charon",
      }),
    }));
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toMatch(/^audio\//);
    expect(response.headers.get("X-Voice-Id")).toBe("gemini-charon");
    expect(response.headers.get("X-Voice-Route")).toBe("standard");
    expect(synth).toHaveBeenCalled();
    expect(await spends()).toBe(1);
    expect(await balance()).toBe(5 + CREDITS.freeCredits - 1);
  });
});

describe("#615: one attempt id, one debit", () => {
  it("a different attempt id debits normally", async () => {
    const before = await (async () => { await call("a-0"); return balance(); })();
    expect((await call("a-1")).status).toBe(200);
    expect(await balance()).toBe(before - 1);
    expect(await spends()).toBe(2);
  });

  it("a failure before the spend releases the slot and leaves the id unused", async () => {
    underCeilingOk = false;
    expect((await call("b-1")).status).toBe(503);
    expect(release).toHaveBeenCalledTimes(1);
    expect(await spends()).toBe(0);
    underCeilingOk = true;
    expect((await call("b-1")).status).toBe(200);
    expect(await spends()).toBe(1);
  });

  it("a failure after the spend keeps the slot, returns the credit, and a repeat of that id debits nothing", async () => {
    voiceOk = false;
    expect((await call("c-1")).status).toBe(502);
    expect(release).not.toHaveBeenCalled();
    expect(await spends()).toBe(1);
    const after = await balance();
    voiceOk = true;
    const again = await call("c-1");
    expect(again.status).toBe(409);
    expect(((await again.json()) as { code: string }).code).toBe("attempt_refunded");
    expect(await balance()).toBe(after);
    expect(await spends()).toBe(1);
  });
});

/** A browser fetch that hands /api/rerecord to the real route and keeps each request's attempt id. */
function browser(adultAccount = false) {
  const ids: (string | undefined)[] = [];
  const answers: Promise<Response>[] = [];
  vi.stubGlobal("window", {
    localStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    location: { search: "", origin: "https://getneville.vercel.app" },
    matchMedia: () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }),
  });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/rerecord") {
      const headers = { ...(init!.headers as Record<string, string>), "x-real-ip": "1.2.3.4" };
      ids.push((init!.headers as Record<string, string>)["X-Attempt-Id"]);
      const answer = import("@/app/api/rerecord/route").then((r) =>
        r.POST(new Request("https://getneville.vercel.app/api/rerecord", { method: "POST", headers, body: init!.body })),
      );
      answers.push(answer);
      return (await answer).clone();
    }
    if (url === "/api/manifest") {
      return new Response(new Uint8Array([1, 2, 3]), { headers: { "X-Script": btoa(JSON.stringify(["You are calm."])), "X-Voice-Id": "v1" } });
    }
    if (url === "/api/voices") return Response.json({
      voices: [{ id: "gemini-charon", name: "Charon", generate: true }],
      ...(adultAccount ? { voiceRoute: "adult", fixedVoice: { id: "orpheus-tara", name: "Tara" } } : {}),
    });
    return new Response(new Uint8Array());
  }));
  return {
    ids,
    settled: () => act(async () => { await Promise.all(answers); }),
    statuses: async () => (await Promise.all(answers)).map((r) => r.status),
  };
}

const button = (root: ReactTestRenderer, label: RegExp): ReactTestInstance =>
  root.root.findAll((n) => n.type === "button" && label.test(n.children.join("")))[0];

/** Two taps on the same rendered button: the second lands before the screen re-renders. */
const doubleTap = (b: ReactTestInstance) =>
  act(async () => {
    const onClick = b.props.onClick;
    onClick();
    onClick();
  });

async function expectOneDebit(net: ReturnType<typeof browser>) {
  await net.settled();
  expect(net.ids).toHaveLength(1);
  expect(net.ids[0]).toMatch(/^[0-9a-f-]{36}$/);
  expect((await net.statuses())).toEqual([200]);
  expect(await spends()).toBe(1);
}

describe("#615: the web screens' own re-record handlers", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("deferred Library Record: even direct repeated calls never debit", async () => {
    const net = browser();
    const Page = (await import("@/app/library/[id]/page")).default;
    let root!: ReactTestRenderer;
    await act(async () => { root = create(React.createElement(Page)); });

    const record = button(root, /record/i);
    expect(record.props.disabled).toBe(true);
    await doubleTap(record);
    await net.settled();
    expect(net.ids).toHaveLength(0);
    expect(await spends()).toBe(0);
    await act(async () => root.unmount());
  });

  it("home page keeps a non-adult recording's voice picker on an adult-enabled account", async () => {
    vi.stubEnv("ADULT_TIER_ENABLED", "true");
    vi.stubEnv("ADULT_TIER_EMAILS", "alice@x.test");
    const net = browser(true);
    const Page = (await import("@/app/page")).default;
    let root!: ReactTestRenderer;
    await act(async () => { root = create(React.createElement(Page)); });
    await act(async () => { root.root.findAllByType("textarea")[0].props.onChange({ target: { value: "calm" } }); });
    await act(async () => { root.root.findByProps({ className: "btn primary block" }).props.onClick(); });
    const originalScript = root.root.findByProps({ "aria-label": "Script" }).props.value;
    await act(async () => { button(root, /^Charon$/).props.onClick(); });
    expect(root.root.findByProps({ "aria-label": "Script" }).props.value).toBe(originalScript);
    await doubleTap(root.root.findByProps({ className: "btn sm primary" }));
    await expectOneDebit(net);
    expect(await balance()).toBe(5 + CREDITS.freeCredits - 1);
    await act(async () => root.unmount());
  });

  it("home page re-record: a double-tap debits once", async () => {
    const net = browser();
    const Page = (await import("@/app/page")).default;
    let root!: ReactTestRenderer;
    await act(async () => { root = create(React.createElement(Page)); });
    const field = (label: string) => root.root.findByProps({ "aria-label": label });

    // Make a recording first: the script editor only shows once there is one.
    await act(async () => { root.root.findAllByType("textarea")[0].props.onChange({ target: { value: "calm" } }); });
    await act(async () => { root.root.findByProps({ className: "btn primary block" }).props.onClick(); });
    await act(async () => { field("Script").props.onChange({ target: { value: "I am calm." } }); });

    await doubleTap(root.root.findByProps({ className: "btn sm primary" }));
    await expectOneDebit(net);
    await act(async () => root.unmount());
  });
});
