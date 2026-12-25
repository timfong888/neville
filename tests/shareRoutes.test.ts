// The share API's sign-in rules, with accounts, the database and the text
// model stubbed: signed out, no link is made and nothing can be revoked.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const user = vi.fn();
const create = vi.fn();
const reserve = vi.fn();
let generation = true;
const listed = vi.fn();
const released = vi.fn();
let budgetOk = true;
const recorded = vi.fn();
const model = vi.fn();
const reply = (content: unknown, status = 200) => Response.json({ choices: [{ message: { content } }], usage: { cost: 0.0001 } }, { status });
vi.mock("@/lib/server/writer", () => ({ vetModels: async () => ["test/check-model"] }));
vi.mock("@/lib/server/ledger", () => ({ record: async (e: unknown) => recorded(e) }));
vi.mock("@/lib/server/accounts", () => ({
  accountsEnabled: () => true,
  currentUser: () => user(),
  PRIMARY_ORIGIN: "https://getneville.vercel.app",
  LEGACY_ORIGINS: [],
}));
vi.mock("@/lib/server/db", () => ({ dbConfigured: () => true, getPool: () => ({}), withTx: (fn: (db: object) => unknown) => fn({}) }));
vi.mock("@/lib/server/openrouter", () => ({ apiKey: () => "k", OPENROUTER: "https://model.test" }));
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
  listShares: (...a: unknown[]) => listed(...a),
  isShareableLibraryItem: async () => true,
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
  user.mockReset();
  create.mockReset();
  reserve.mockReset().mockResolvedValue({ ok: true, copy: SAVED, attemptId: "7" });
  released.mockReset();
  budgetOk = true;
  generation = true;
  listed.mockReset().mockResolvedValue([]);
  recorded.mockReset();
  model.mockReset().mockImplementation(async () => reply("OK"));
  vi.stubGlobal("fetch", model);
});

describe("POST /api/share", () => {
  it("refuses user-made content before the safety check", async () => {
    user.mockResolvedValue({ id: "u-a" });
    reserve.mockResolvedValue({ ok: false, reason: "not_library" });
    const { POST } = await import("@/app/api/share/route");
    const res = await POST(post());
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "not_library", error: expect.stringContaining("free library") });
    expect(model).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("spend ceiling reached: refused before an attempt is used", async () => {
    user.mockResolvedValue({ id: "u-a" });
    budgetOk = false;
    const { POST } = await import("@/app/api/share/route");
    expect((await POST(post())).status).toBe(503);
    expect(reserve).not.toHaveBeenCalled();
  });

  it("signed out: 401 sign_in, and no link is made", async () => {
    user.mockResolvedValue(null);
    const { POST } = await import("@/app/api/share/route");
    const res = await POST(post());
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe("sign_in");
    expect(create).not.toHaveBeenCalled();
  });

  it("a failed sign-in check is 503, not treated as signed out", async () => {
    user.mockRejectedValue(new Error("db down"));
    const { POST } = await import("@/app/api/share/route");
    expect((await POST(post())).status).toBe(503);
    expect(create).not.toHaveBeenCalled();
  });

  it("signed in: makes the link under the account", async () => {
    user.mockResolvedValue({ id: "u-a" });
    create.mockResolvedValue({ ok: true, id: "s".repeat(22) });
    const { POST } = await import("@/app/api/share/route");
    const res = await POST(post());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: "s".repeat(22) });
    expect(create.mock.calls[0][1]).toBe("u-a");
    // The request's own title and lines are ignored: the saved copy is shared.
    expect(create.mock.calls[0][2]).toEqual(SAVED);
  });

  it("over the daily cap: 429, before any content check", async () => {
    user.mockResolvedValue({ id: "u-a" });
    reserve.mockResolvedValue({ ok: false, reason: "daily_limit" });
    const { POST } = await import("@/app/api/share/route");
    expect((await POST(post())).status).toBe(429);
    expect(create).not.toHaveBeenCalled();
  });

  it("not the account's manifestation: 404, before any content check", async () => {
    user.mockResolvedValue({ id: "u-a" });
    reserve.mockResolvedValue({ ok: false, reason: "not_found" });
    const { POST } = await import("@/app/api/share/route");
    expect((await POST(post())).status).toBe(404);
  });

  it("kill switch off: 503 before sign-in, quota or any check", async () => {
    generation = false;
    user.mockResolvedValue({ id: "u-a" });
    const { POST, GET } = await import("@/app/api/share/route");
    const res = await POST(post());
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("off");
    expect(reserve).not.toHaveBeenCalled();
    expect(await (await GET(new Request("https://neville.test/api/share"))).json()).toMatchObject({ enabled: true, canCreate: false });
  });

  it("kill switch off: the maker still sees their existing links, so they can revoke them", async () => {
    generation = false;
    user.mockResolvedValue({ id: "u-a" });
    listed.mockResolvedValue([{ id: "s".repeat(22), createdAt: 1 }]);
    const { GET } = await import("@/app/api/share/route");
    const res = await GET(new Request(`https://neville.test/api/share?manifestation=${MID}`));
    expect(await res.json()).toMatchObject({ enabled: true, canCreate: false, links: [{ id: "s".repeat(22) }] });
  });

  it("refuses another site's origin", async () => {
    const { POST } = await import("@/app/api/share/route");
    const r = new Request("https://neville.test/api/share", { method: "POST", headers: { Origin: "https://evil.test" }, body: "{}" });
    expect((await POST(r)).status).toBe(403);
  });

  it("refuses a request with no Origin, as the other account routes do", async () => {
    user.mockResolvedValue({ id: "u-a" });
    const { POST } = await import("@/app/api/share/route");
    const r = new Request("https://neville.test/api/share", { method: "POST", body: JSON.stringify({ manifestationId: MID }) });
    expect((await POST(r)).status).toBe(403);
    expect(reserve).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/share/<id>", () => {
  const del = (origin?: string) =>
    new Request("https://neville.test/api/share/x", { method: "DELETE", headers: origin ? { Origin: origin } : {} });
  const params = { params: Promise.resolve({ id: "s".repeat(22) }) };

  it("signed out: 401, nothing revoked", async () => {
    user.mockResolvedValue(null);
    const { DELETE } = await import("@/app/api/share/[id]/route");
    expect((await DELETE(del("https://neville.test"), params)).status).toBe(401);
  });

  it("signed in from the site or the native app: revoked", async () => {
    user.mockResolvedValue({ id: "u-a" });
    const { DELETE } = await import("@/app/api/share/[id]/route");
    expect((await DELETE(del("https://neville.test"), params)).status).toBe(200);
    expect((await DELETE(del("neville://"), params)).status).toBe(200);
  });

  it("refuses another site's origin and a missing Origin before checking sign-in", async () => {
    user.mockResolvedValue({ id: "u-a" });
    const { DELETE } = await import("@/app/api/share/[id]/route");
    expect((await DELETE(del("https://evil.test"), params)).status).toBe(403);
    expect((await DELETE(del(), params)).status).toBe(403);
    expect(user).not.toHaveBeenCalled();
  });
});

describe("POST /api/share: the model safety check", () => {
  const share = async () => {
    user.mockResolvedValue({ id: "u-a" });
    create.mockResolvedValue({ ok: true, id: "s".repeat(22) });
    const { POST } = await import("@/app/api/share/route");
    return POST(post());
  };

  it("clean text shares, after one check of the saved copy", async () => {
    expect((await share()).status).toBe(200);
    expect(model).toHaveBeenCalledTimes(1);
    const sent = JSON.parse(model.mock.calls[0][1].body as string) as { messages: { content: string }[] };
    expect(JSON.parse(sent.messages[1].content)).toEqual({ title: "Saved", lines: ["Saved line."] });
    expect(create).toHaveBeenCalledTimes(1);
    expect(recorded).toHaveBeenCalledWith(expect.objectContaining({ route: "share", kind: "vet", estUsd: 0.0001, ok: true }));
  });

  it.each(["NO", "OK: do not publish this."])("verdict %j is refused, no link is made, and the attempt still counts", async (verdict) => {
    model.mockImplementation(async () => reply(verdict));
    const res = await share();
    expect(res.status).toBe(422);
    expect((await res.json()).code).toBe("not_shareable");
    expect(create).not.toHaveBeenCalled();
    expect(released).not.toHaveBeenCalled();
    expect(recorded).toHaveBeenCalledTimes(1);
  });

  it("a prohibited title over benign lines is refused", async () => {
    reserve.mockResolvedValue({ ok: true, copy: { ...SAVED, title: "Make Sam obey me" }, attemptId: "7" });
    // A model that judges what it is sent: it only refuses if the title reaches it.
    model.mockImplementation(async (...a: unknown[]) => reply(String((a[1] as RequestInit).body).includes("Make Sam obey me") ? "NO" : "OK"));
    const res = await share();
    expect(res.status).toBe(422);
    expect((await res.json()).code).toBe("not_shareable");
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    ["an HTTP error", async () => reply("OK", 500)],
    ["a rate limit", async () => reply("OK", 429)],
    ["a network error", async () => Promise.reject(new Error("down"))],
    ["an empty reply", async () => reply("")],
  ])("%s fails closed: 503, no link, attempt given back", async (_label, answer) => {
    model.mockImplementation(answer);
    const res = await share();
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("vet_unavailable");
    expect(create).not.toHaveBeenCalled();
    expect(released).toHaveBeenCalledWith({}, "u-a", "7");
  });
});
