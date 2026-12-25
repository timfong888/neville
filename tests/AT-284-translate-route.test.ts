// Tests for issue #284: "Your words" mode uses LLM translation via translateWish,
// not just regex. Labels renamed to "Your words" / "Make it longer".
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));

vi.mock("server-only", () => ({}));

// Track whether translateWish is called and what it returns.
let translateWishCalled = false;
let translateWishArgs: { want: string; key: string } | null = null;
let translatedTitle: string | undefined = "I am at peace";
let userEmail = "adult@test.com";
const TRANSLATED_LINES = ["You are peaceful and calm.", "You breathe with ease."];
const TRANSLATED_TITLE = "I am at peace";

vi.mock("@/lib/translate", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/lib/translate")>();
  return {
    ...orig,
    translateWish: async (want: string, opts: { key: string }) => {
      translateWishCalled = true;
      translateWishArgs = { want, key: opts.key };
      return { lines: TRANSLATED_LINES, source: "model" as const, title: translatedTitle };
    },
  };
});

vi.mock("@/lib/server/writer", () => ({
  writeScript: async () => ({
    lines: ["You are enough."], refrain: "You are enough.", source: "model", model: "m", costUsd: 0.001,
  }),
  writeAdultScript: async () => ({
    ok: true, script: { lines: ["OK."], refrain: "OK.", source: "model" },
  }),
  scriptModels: async () => ["m"],
  adultScriptModels: async () => ["sao10k/l3.1-euryale-70b"],
}));

vi.mock("@/lib/server/vet", () => ({ vetScript: async () => ({ ok: true, model: "v", costUsd: 0, explicit: false, modelCalls: [] }) }));
const recordCalls: Parameters<typeof import("@/lib/server/ledger").record>[0][] = [];
vi.mock("@/lib/server/ledger", () => ({
  record: async (e: Parameters<typeof import("@/lib/server/ledger").record>[0]) => { recordCalls.push(e); },
  estimateSpeech: async () => 0,
}));
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));

vi.mock("@/lib/server/accounts", () => ({
  currentUser: async () => ({ id: "u1", email: userEmail, emailVerified: true }),
}));

vi.mock("@/lib/server/paywall", () => ({
  runPaid: (fn: (s: { deadlineAt?: number }) => Promise<Response>) => fn({ deadlineAt: Date.now() + 60_000 }),
  charge: async () => ({ left: null, refund: async () => {}, fulfil: async () => {} }),
  whoIsAsking: async () => ({ email: "adult@test.com" }),
  timeoutResponse: () => new Response("timeout", { status: 503 }),
  timeoutAnswer: () => new Response("timeout", { status: 503 }),
  voiceBudget: (_: unknown, ms: number) => ms,
  paywallEnabled: () => false,
}));

vi.mock("@/lib/server/limits", () => ({
  LIMITS: {
    maxWantChars: 280,
    maxScriptChars: 800,
    adultTtsFallback: [],
    adultExplicitTtsProvider: "dedicated-adult",
    adultTtsCandidates: [{ id: "dedicated-adult", model: "test/adult", voice: "dedicated" }],
    nameEveryWords: 50, nameMin: 5, nameMax: 8, minGapWords: 10,
  },
  generationEnabled: () => true,
  takeSlot: async () => null,
  underCeiling: async () => ({ ok: true, usage: 0 }),
}));

vi.mock("@/lib/credits", () => ({
  isFilterRelaxed: () => false,
  isUnlimited: () => false,
  paywallEnabled: () => false,
}));

let server: Server;
let POST: (req: Request) => Promise<Response>;

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url?.startsWith("/audio/speech")) {
      res.setHeader("Content-Type", "audio/pcm;rate=24000");
      res.end(Buffer.alloc(480));
      return;
    }
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address() as { port: number };
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${addr.port}`;
  process.env.OPENROUTER_API_KEY = "test-key";
  process.env.ADULT_TIER_ENABLED = "true";
  process.env.ADULT_TIER_EMAILS = "adult@test.com";
  ({ POST } = await import("@/app/api/manifest/route"));
});

afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.ADULT_TIER_ENABLED;
  delete process.env.ADULT_TIER_EMAILS;
});

beforeEach(() => {
  translateWishCalled = false;
  translateWishArgs = null;
  translatedTitle = TRANSLATED_TITLE;
  userEmail = "adult@test.com";
  recordCalls.length = 0;
});

const req = (body: object) =>
  new Request("http://localhost/api/manifest", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-real-ip": "1.2.3.5", "X-Neville-Voice-Contract": "fixed-v1" },
    body: JSON.stringify(body),
  });

function decodeScript(header: string | null): string[] {
  if (!header) return [];
  const bin = atob(header);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes)) as string[];
}

describe("POST /api/manifest — exact mode uses translateWish (#284)", () => {
  it("exact mode calls translateWish, not just regex", async () => {
    const res = await POST(req({ want: "I am peaceful and calm.", name: "Tim", scriptMode: "exact" }));
    expect(res.status).toBe(200);
    expect(translateWishCalled).toBe(true);
    expect(translateWishArgs?.want).toBe("I am peaceful and calm.");
  });

  it("translated lines appear in the response script", async () => {
    const res = await POST(req({ want: "I am peaceful.", name: "", scriptMode: "exact" }));
    expect(res.status).toBe(200);
    const lines = decodeScript(res.headers.get("X-Script"));
    const joined = lines.join(" ");
    expect(TRANSLATED_LINES.every((t) => joined.includes(t.replace(/\.$/, "")))).toBe(true);
  });

  it("translated title appears in X-Title header", async () => {
    const res = await POST(req({ want: "I am calm.", name: "", scriptMode: "exact" }));
    expect(res.status).toBe(200);
    const raw = res.headers.get("X-Title");
    expect(raw).toBeTruthy();
    const title = Buffer.from(raw!, "base64").toString("utf8");
    expect(title).toBe(TRANSLATED_TITLE);
  });

  it.each(["adult@test.com", "standard@test.com"])("falls back to a wish-derived title for %s", async (email) => {
    userEmail = email;
    translatedTitle = undefined;
    const res = await POST(req({ want: "I am confident and calm", scriptMode: "exact" }));
    expect(res.status).toBe(200);
    expect(translateWishCalled).toBe(true);
    expect(Buffer.from(res.headers.get("X-Title")!, "base64").toString("utf8")).toBe("Confident and calm");
  });

  it("non-exact mode does NOT call translateWish", async () => {
    const res = await POST(req({ want: "I am calm.", name: "Tim" }));
    expect(res.status).toBe(200);
    expect(translateWishCalled).toBe(false);
  });

  it("exact mode records translateWish model call in the usage ledger", async () => {
    const res = await POST(req({ want: "I am peaceful and calm.", name: "Tim", scriptMode: "exact" }));
    expect(res.status).toBe(200);
    const entry = recordCalls.find((e) => e.kind === "script" && e.source === "exact" && e.model !== null);
    expect(entry).toBeDefined();
    expect(entry?.model).toBeTruthy();
  });
});

describe("UI labels renamed to 'Your words' / 'Make it longer' (#284)", () => {
  it("web page uses 'Your words' label (not 'Exactly my words')", () => {
    const src = readFileSync(join(root, "app/page.tsx"), "utf8");
    expect(src).toContain("Your words");
    expect(src).not.toMatch(/Exactly my words/);
  });

  it("web page uses 'Make it longer' label (not 'Enhance with AI')", () => {
    const src = readFileSync(join(root, "app/page.tsx"), "utf8");
    expect(src).toContain("Make it longer");
    expect(src).not.toMatch(/Enhance with AI/);
  });

  it("native app uses 'Your words' label (not 'Exactly my words')", () => {
    const src = readFileSync(join(root, "native/app/(tabs)/create/index.tsx"), "utf8");
    expect(src).toContain("Your words");
    expect(src).not.toMatch(/Exactly my words/);
  });

  it("native app uses 'Make it longer' label (not 'Enhance with AI')", () => {
    const src = readFileSync(join(root, "native/app/(tabs)/create/index.tsx"), "utf8");
    expect(src).toContain("Make it longer");
    expect(src).not.toMatch(/Enhance with AI/);
  });
});
