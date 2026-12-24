// Slot accounting: after a paid call (writer or voice), a voice failure must
// NOT release the slot. Failures before any paid call DO release the slot.
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import limits from "@/config/limits.json";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/server/paywall", async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import("@/lib/server/paywall");
  return { ...actual, voiceBudget: (_state: unknown, ms: number) => ms };
});

let speechFails = false;
let server: Server;
let POST: (req: Request) => Promise<Response>;
let L: typeof import("@/lib/server/ledger");

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const path = req.url ?? "";
      res.setHeader("Content-Type", "application/json");
      if (path.startsWith("/key")) return res.end(JSON.stringify({ data: { usage: 0, limit_remaining: null } }));
      if (path.startsWith("/models")) return res.end(JSON.stringify({ data: [{ id: "google/gemini-2.5-flash-lite" }] }));
      if (path.startsWith("/chat/completions")) {
        return res.end(JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ lines: ["I am at peace."], refrain: "Peace." }) } }],
          usage: { total_tokens: 10 },
          model: "test/model",
        }));
      }
      if (path.startsWith("/audio/speech")) {
        if (speechFails) { res.statusCode = 500; return res.end("{}"); }
        res.setHeader("Content-Type", "audio/pcm;rate=24000");
        return res.end(Buffer.alloc(480));
      }
      res.statusCode = 404;
      res.end("{}");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no port");
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${addr.port}`;
  process.env.OPENROUTER_API_KEY = "test-key";
  process.env.VERCEL_GIT_COMMIT_SHA = "0123abcd0123abcd0123abcd0123abcd0123abcd";
  ({ POST } = await import("@/app/api/manifest/route"));
  L = await import("@/lib/server/ledger");
});

afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.VERCEL_GIT_COMMIT_SHA;
});

beforeEach(() => {
  speechFails = false;
  delete process.env.SPEECH_ENABLED;
  L.setLedger(new L.MemoryLedger());
  L.resetAlerts();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

const from = (ip: string) =>
  new Request("http://localhost/api/manifest", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-real-ip": ip },
    body: JSON.stringify({ want: "I am calm" }),
  });

describe("manifest slot accounting after spend", () => {
  it("paid writer ran then voice fails → slot NOT released", async () => {
    const ip = "10.99.0.1";
    for (let i = 0; i < limits.perIpPerDay - 1; i++) {
      expect((await POST(from(ip))).status).toBe(200);
    }
    speechFails = true;
    const failRes = await POST(from(ip));
    expect(failRes.status).toBe(502);
    speechFails = false;
    const nextRes = await POST(from(ip));
    expect(nextRes.status).toBe(429);
  });

  it("failure before any paid call (kill switch) → slot released", async () => {
    const ip = "10.99.0.2";
    for (let i = 0; i < limits.perIpPerDay - 1; i++) {
      expect((await POST(from(ip))).status).toBe(200);
    }
    process.env.SPEECH_ENABLED = "false";
    const failRes = await POST(from(ip));
    expect(failRes.status).toBe(503);
    delete process.env.SPEECH_ENABLED;
    const nextRes = await POST(from(ip));
    expect(nextRes.status).toBe(200);
  });
});
