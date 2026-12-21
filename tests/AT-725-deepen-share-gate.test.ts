import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const share = {
  saved: null as { manifestationId: string; title: string; lines: string[]; voiceName: string } | null,
  created: [] as unknown[],
};

vi.mock("@/lib/server/openrouter", () => ({ apiKey: () => "test-key" }));
vi.mock("@/lib/server/limits", () => ({
  LIMITS: { maxScriptChars: 1_000 },
  generationEnabled: () => true,
  underCeiling: async () => ({ ok: true }),
}));
vi.mock("@/lib/server/accounts", () => ({
  accountsEnabled: () => true,
  currentUser: async () => ({ id: "u1", email: "test@example.com" }),
}));
vi.mock("@/lib/server/db", () => ({ dbConfigured: () => true, withTx: (fn: (db: object) => unknown) => fn({}) }));
vi.mock("@/lib/server/origin", () => ({ sameSiteRequest: () => true }));
vi.mock("@/lib/server/shareDb", () => ({
  MAX_LINKS_PER_DAY: 20,
  reserveShareAttempt: async () => (
    share.saved ? { ok: true, copy: share.saved, attemptId: "test-attempt" } : { ok: false, reason: "not_found" }
  ),
  createShare: async (_db: unknown, _user: string, input: unknown) => {
    share.created.push(input);
    return { ok: true, id: "link-1" };
  },
  releaseShareAttempt: async () => undefined,
  listShares: async () => [],
  revokeShare: async () => true,
}));

const MID = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";
const shareRequest = () =>
  new Request("https://neville.test/api/share", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://neville.test" },
    body: JSON.stringify({ manifestationId: MID }),
  });

let POST: (req: Request) => Promise<Response>;

beforeEach(async () => {
  share.saved = null;
  share.created = [];
  vi.resetModules();
  ({ POST } = await import("@/app/api/share/route"));
});

describe("AT-725 share gate", () => {
  it("refuses an account copy that mentions someone under 18", async () => {
    share.saved = {
      manifestationId: MID,
      title: "Quiet evening",
      lines: ["A 17-year-old is here."],
      voiceName: "",
    };

    const res = await POST(shareRequest());

    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "not_shareable" });
    expect(share.created).toHaveLength(0);
  });

  it("does not share a recording that is absent from the account", async () => {
    const res = await POST(shareRequest());

    expect(res.status).toBe(404);
    expect(share.created).toHaveLength(0);
  });
});