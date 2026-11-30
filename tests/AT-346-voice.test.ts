// Acceptance-level regression tests for issue #346.
// Server-side: route returns supportCode on 422 and 502; ledger dedup.
// Native-side tests (voice race, startRecording voice choice) are in
// tests/nativeAT346-voice.test.ts (require `npm ci --prefix native`).

import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// ── Route stub — mirrors the pattern in rerecord-route.test.ts ────────────────

let vetReply = "OK";
let speechFails = false;
let server: Server;
let POST: (req: Request) => Promise<Response>;
let L: typeof import("@/lib/server/ledger");
let ipN = 100;

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const path = req.url ?? "";
      if (path.startsWith("/key")) return res.end(JSON.stringify({ data: { usage: 0, limit_remaining: null } }));
      if (path.startsWith("/models")) return res.end(JSON.stringify({ data: [{ id: "google/gemini-2.5-flash-lite" }] }));
      if (path.startsWith("/chat/completions")) {
        return res.end(JSON.stringify({ choices: [{ message: { content: vetReply } }], usage: { cost: 0.00002 } }));
      }
      if (path.startsWith("/audio/speech") && speechFails) {
        res.statusCode = 500;
        return res.end("{}");
      }
      if (path.startsWith("/audio/speech")) {
        res.setHeader("Content-Type", "audio/pcm;rate=24000");
        return res.end(Buffer.alloc(480));
      }
      res.statusCode = 404;
      res.end("{}");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address() as { port: number };
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${addr.port}`;
  process.env.OPENROUTER_API_KEY = "test-key";
  ({ POST } = await import("@/app/api/rerecord/route"));
  L = await import("@/lib/server/ledger");
});

afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
  delete process.env.OPENROUTER_API_KEY;
});

beforeEach(() => {
  vetReply = "OK";
  speechFails = false;
  L.setLedger(new L.MemoryLedger());
  L.resetAlerts();
});

const req = (body: unknown = { lines: ["You are calm.", "You are steady."], voiceId: null }) =>
  new Request("http://localhost/api/rerecord", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-real-ip": `10.0.0.${++ipN}` },
    body: JSON.stringify(body),
  });

// ── 346-a: warning shows support code on 422 ─────────────────────────────────

describe("AT-346 rerecord: 422 vet refusal includes supportCode", () => {
  it("body has supportCode when vet rejects the script", async () => {
    vetReply = "NO";
    const res = await POST(req());
    expect(res.status).toBe(422);
    const j = await res.json() as { supportCode?: string; attemptId?: string };
    expect(typeof j.supportCode).toBe("string");
    expect(j.supportCode!.length).toBe(8);
  });

  it("X-Support-Code header matches body supportCode on 422", async () => {
    vetReply = "NO";
    const res = await POST(req());
    const j = await res.json() as { supportCode?: string };
    expect(j.supportCode).toBe(res.headers.get("X-Support-Code"));
  });
});

// ── 346-b: warning shows support code on 502 ─────────────────────────────────

describe("AT-346 rerecord: 502 voice failure includes supportCode", () => {
  it("body has supportCode when voice call fails", async () => {
    speechFails = true;
    const res = await POST(req());
    expect(res.status).toBe(502);
    const j = await res.json() as { supportCode?: string };
    expect(typeof j.supportCode).toBe("string");
    expect(j.supportCode!.length).toBe(8);
  });

  it("X-Support-Code header matches body supportCode on 502", async () => {
    speechFails = true;
    const res = await POST(req());
    const j = await res.json() as { supportCode?: string };
    expect(j.supportCode).toBe(res.headers.get("X-Support-Code"));
  });

  it("X-Requested-Voice-Id echoes the requested voice in success response", async () => {
    const res = await POST(req({ lines: ["You are calm."], voiceId: "gemini-sulafat" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Requested-Voice-Id")).toBe("gemini-sulafat");
  });
});

// ── 346-c: ledger dedup — same attempt_id + kind + route stores one entry ─────

describe("AT-346 ledger: same attempt_id + kind + route is idempotent", () => {
  it("records only one entry when called twice with the same attempt_id", async () => {
    const entry = {
      route: "rerecord" as const,
      kind: "speech" as const,
      model: "google/gemini-3.8-flash-lite-tts",
      voiceId: "gemini-sulafat",
      requested_voice_id: "gemini-sulafat",
      chars: 50,
      estUsd: 0.0001,
      attempt_id: "dedup-346-test-id",
    };

    await L.record(entry);
    await L.record(entry);

    const rows = await L.ledger().recent(10);
    const matching = rows.filter((r) => r.attempt_id === "dedup-346-test-id");
    expect(matching).toHaveLength(1);
    expect(matching[0]).toMatchObject({ requested_voice_id: "gemini-sulafat", voiceId: "gemini-sulafat" });
  });
});
