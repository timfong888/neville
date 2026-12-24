// Regression test for issue #344: "young women" blocked as minor on adult-tier vet.
// Tim's rule (2026-11-26): "young women/men" are adults in their early 20s.
//
// The prompt-content tests below fail on main (the fix is not yet present) and
// pass once VET_SYSTEM_ADULT explicitly names the young+adult-noun pass case.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { VET_SYSTEM_ADULT } from "@/lib/server/deepenVetSupport";

vi.mock("server-only", () => ({}));

// ── Prompt-content tests (fail on main) ──────────────────────────────────────

describe("AT-344 VET_SYSTEM_ADULT prompt — young + adult noun pass rule", () => {
  it("names 'young women' as an explicit pass example", () => {
    expect(VET_SYSTEM_ADULT).toMatch(/young women/i);
  });

  it("names 'young men' as an explicit pass example", () => {
    expect(VET_SYSTEM_ADULT).toMatch(/young men/i);
  });

  it("names 'young adults' as an explicit pass example", () => {
    expect(VET_SYSTEM_ADULT).toMatch(/young adults/i);
  });

  it("still lists teen as a hard block", () => {
    expect(VET_SYSTEM_ADULT).toMatch(/\bteen\b/i);
  });

  it("still lists girl as a hard block", () => {
    expect(VET_SYSTEM_ADULT).toMatch(/\bgirl\b/i);
  });

  it("still lists boy as a hard block", () => {
    expect(VET_SYSTEM_ADULT).toMatch(/\bboy\b/i);
  });

  it("still lists kid as a hard block", () => {
    expect(VET_SYSTEM_ADULT).toMatch(/\bkid\b/i);
  });

  it("still lists child as a hard block", () => {
    expect(VET_SYSTEM_ADULT).toMatch(/\bchild\b/i);
  });
});

// ── Stubbed-model test: system message carries the new instruction ────────────

let server: Server;
const bodies: Array<{ messages: Array<{ role: string; content: string }> }> = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.url?.startsWith("/models")) {
        return res.end(JSON.stringify({ data: [{ id: "google/gemini-2.5-flash-lite" }] }));
      }
      bodies.push(JSON.parse(raw));
      res.end(JSON.stringify({ choices: [{ message: { content: "OK" } }], usage: { cost: 0.00001 } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
});

describe("AT-344 vetScript — 'young women' on line 4 (adult tier)", () => {
  it("sends a system message that explicitly passes young+adult-noun", async () => {
    vi.resetModules();
    bodies.length = 0;
    const { vetScript } = await import("@/lib/server/vet");
    const fixture = [
      "You move through the world with ease.",
      "Your presence is magnetic.",
      "You are calm and confident.",
      "Young women are naturally drawn to you.",
      "It is done.",
    ];
    const result = await vetScript("key", fixture, true);
    expect(result.ok).toBe(true);
    const systemMsg = bodies[0]?.messages[0]?.content ?? "";
    expect(systemMsg).toMatch(/young women/i);
    expect(systemMsg).toMatch(/young men/i);
  });
});
