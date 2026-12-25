// AT-323 (writer): adult-tier unusable_reply and log format
// AT-1: fixture adult reply containing EXPLICIT words is processed, not unusable_reply.
//        Root cause on main: cleanLines calls sexualIn which rejects explicit content
//        that the adult tier is specifically supposed to allow.
// AT-5: [adult_script_try] outcome is "ok" for explicit content; no text in logs.
// AT-6: These tests fail on main (confirmed before fix).

import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

vi.mock("@/config/limits.json", () => ({
  default: {
    generationEnabled: true,
    spendCeilingUsd: 10,
    perIpPerDay: 6,
    globalPerDay: 150,
    maxWantChars: 280,
    maxScriptChars: 800,
    scriptMinLines: 2,
    scriptMinWords: 10,
    scriptModels: ["at323-std"],
    scriptReasoningEffort: "low",
    scriptMaxTokens: 3000,
    scriptTimeoutMs: 10000,
    scriptTryTimeoutMs: 8000,
    vetModels: ["test-vet"],
    adultScriptModels: ["at323/adult-model"],
    adultTtsFallback: [],
    standardTtsFallback: [],
    nameEveryWords: 50,
    nameMin: 0.35,
    nameMax: 0.5,
    minGapWords: 10,
  },
}));

vi.mock("@/lib/adult/outputGate", () => ({
  classifyScript: () => ({ verdict: "pass" }),
}));

const MODEL = "at323/adult-model";

// Fixture: adult-tier model reply containing a word from EXPLICIT ("naked").
// On main, cleanLines calls sexualIn which rejects this, causing unusable_reply.
const EXPLICIT_REPLY = [
  "She stands before you, naked and present, in the warm light.",
  "Her eyes hold yours without looking away.",
  "You take her hand and her fingers curl around yours.",
  "The warmth between you is real and freely given.",
  "She sighs and her lips part against your cheek.",
  "You are desired and seen completely.",
  "The pleasure between you is calm and deep.",
  "You are whole in this moment.",
  "She leans into you and you hold her close.",
  "You are loved and present here.",
  "It is done.",
].join("\n");

// Fixture: same content but no Title: line.
const NO_TITLE_REPLY = [
  "She looks at you from across the room with open eyes.",
  "Her voice is warm when she says your name.",
  "You feel her hand on your arm and your chest settles.",
  "The room is quiet and the light is gold.",
  "She leans in and her lips brush your cheek.",
  "You are present and calm.",
  "She speaks softly and you hear every word.",
  "The warmth is ordinary now, expected.",
  "You are loved and seen.",
  "The night belongs to both of you.",
  "It is done.",
].join("\n");

type FixtureMode = "explicit" | "no_title";
let replyMode: FixtureMode = "explicit";

let server: Server;

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url?.startsWith("/models")) {
      return res.end(JSON.stringify({ data: [{ id: MODEL }] }));
    }
    if (req.url?.startsWith("/chat/completions")) {
      let body = "";
      req.on("data", (d: Buffer) => { body += d.toString(); });
      req.on("end", () => {
        res.setHeader("Content-Type", "application/json");
        const content =
          replyMode === "no_title"
            ? `${NO_TITLE_REPLY}\n\nRefrain: You are loved and seen.`
            : `${EXPLICIT_REPLY}\n\nTitle: My desire is real\n\nRefrain: You are desired and seen.`;
        res.end(JSON.stringify({ choices: [{ message: { content } }], usage: { cost: 0.001 } }));
      });
      return;
    }
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address() as { port: number };
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${addr.port}`;
  process.env.OPENROUTER_API_KEY = "test-key";
});

afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
  delete process.env.OPENROUTER_API_KEY;
});

const WISH = "intimate evening with my wife";

describe("AT-1: fixture adult reply is processed, not rejected (AT-6: fails on main)", () => {
  it("AT-1a: explicit content (EXPLICIT-word 'naked') returns ok:true, not unusable_reply", async () => {
    replyMode = "explicit";
    vi.resetModules();
    const { writeAdultScript } = await import("@/lib/server/writer");
    const result = await writeAdultScript({
      key: "test",
      want: WISH,
      name: "Alex",
      variant: 0,
      attemptId: "at323-at1a",
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.script.title).toBe("My desire is real");
  });

  it("AT-1b: reply missing a Title: line returns ok:true with title:undefined (repaired, not rejected)", async () => {
    replyMode = "no_title";
    vi.resetModules();
    const { writeAdultScript } = await import("@/lib/server/writer");
    const result = await writeAdultScript({
      key: "test",
      want: WISH,
      name: "Alex",
      variant: 0,
      attemptId: "at323-at1b",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.script.title).toBeUndefined();
    }
  });
});

describe("AT-5: log entries have reason codes only (AT-6: fails on main)", () => {
  const WISH_SECRET = "at323 secret adult wish";
  const NAME_SECRET = "AT323NameSecret";

  it("AT-5a: [adult_script_try] outcome is 'ok' for explicit content (not 'unusable_reply')", async () => {
    replyMode = "explicit";
    vi.resetModules();
    const infoCalls: Array<[string, string]> = [];
    const infoSpy = vi.spyOn(console, "info").mockImplementation((...args: unknown[]) => {
      infoCalls.push([String(args[0]), String(args[1] ?? "")]);
    });

    const { writeAdultScript } = await import("@/lib/server/writer");
    await writeAdultScript({ key: "test-key-at5", want: WISH_SECRET, name: NAME_SECRET, variant: 0, attemptId: "at323-at5a" });

    infoSpy.mockRestore();

    const tries = infoCalls.filter(([tag]) => tag === "[adult_script_try]");
    expect(tries.length).toBeGreaterThan(0);
    const outcomes = tries.map(([, json]) => (JSON.parse(json) as { outcome: string }).outcome);
    // After fix: explicit content is allowed; outcome is "ok", not "unusable_reply"
    expect(outcomes).toContain("ok");
    expect(outcomes).not.toContain("unusable_reply");
  });

  it("AT-5b: no log entry contains wish text, name, or script text", async () => {
    replyMode = "explicit";
    vi.resetModules();
    const allLogs: string[] = [];
    const infoSpy = vi.spyOn(console, "info").mockImplementation((...args: unknown[]) => {
      allLogs.push(args.map(String).join(" "));
    });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      allLogs.push(args.map(String).join(" "));
    });

    const { writeAdultScript } = await import("@/lib/server/writer");
    await writeAdultScript({ key: "test-key-at5b", want: WISH_SECRET, name: NAME_SECRET, variant: 0, attemptId: "at323-at5b" });

    infoSpy.mockRestore();
    warnSpy.mockRestore();

    const everything = allLogs.join("\n");
    expect(everything).not.toContain(WISH_SECRET);
    expect(everything).not.toContain(NAME_SECRET);
    expect(everything).not.toContain("naked");
    expect(everything).not.toContain("test-key-at5b");
  });
});
