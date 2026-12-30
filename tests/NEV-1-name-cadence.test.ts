// NEV-1 (#994): the first name is in sentence 1, then about every third sentence
// at a varied position; a script of five sentences or fewer has it in every one.
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { exactLines, nameByCadence } from "@/lib/prompt";

vi.mock("server-only", () => ({}));
vi.mock("@/config/limits.json", async () => {
  const actual = await vi.importActual<{ default: Record<string, unknown> }>("@/config/limits.json");
  return { default: { ...actual.default, scriptModels: ["writer"], vetModels: ["namer"], titleModel: "" } };
});

const SENTENCES = [
  "You open the door and step inside.",
  "Warm light rests on the wooden floor.",
  "Your shoulders drop as the room settles.",
  "You hear laughter from the kitchen.",
  "The table is set for your friends.",
  "A chair waits where you like it.",
  "You taste the bread and it is warm.",
  "Your chest is loose and your breath slow.",
  "This home is yours and you know it.",
  "You lean back and watch the evening come.",
  "The garden smells of rain and mint.",
  "You sleep well in this quiet house.",
];

let server: Server;
let reply: string[] = SENTENCES;

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url?.startsWith("/models")) return res.end(JSON.stringify({ data: [{ id: "writer" }, { id: "namer" }] }));
    let body = "";
    req.on("data", (d: Buffer) => { body += d.toString(); });
    req.on("end", () => {
      if ((JSON.parse(body) as { model: string }).model === "namer") return res.writeHead(500).end();
      res.end(JSON.stringify({ choices: [{ message: { content: reply.join("\n") } }] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
});

/** An AI script of these sentences; the writer adds its closing line, one more sentence. */
const aiLines = async (sentences: string[], name: string) => {
  reply = sentences;
  // Imported here because openrouter.ts reads OPENROUTER_BASE_URL at load.
  const { writeScript } = await import("@/lib/server/writer");
  return (await writeScript({ key: "k", want: "a home of my own", name, variant: 0 })).lines;
};
const typed = (n: number) => Array.from({ length: n }, (_, i) => `I am ready for day ${i}.`).join(" ");
const named = (lines: string[]) => lines.flatMap((l, i) => (/\bTim\b/.test(l) ? [i] : []));
const position = (l: string) => (l.startsWith("Tim, ") ? "start" : /, Tim\.$/.test(l) ? "end" : "middle");

function expectCadence(lines: string[]) {
  const at = named(lines);
  expect(at[0]).toBe(0);
  const gaps = at.slice(1).map((i, k) => i - at[k]);
  expect(gaps.every((g) => g >= 2 && g <= 4)).toBe(true);
  expect(new Set(gaps).size).toBeGreaterThan(1);
  expect(lines.length - at.at(-1)!).toBeLessThanOrEqual(4);
  expect(new Set(at.map((i) => position(lines[i]))).size).toBeGreaterThan(1);
}

describe("NEV-1: five sentences or fewer carry the name in every sentence", () => {
  it.each([1, 2, 5])("typed script of %i", (n) => {
    const { lines } = exactLines(typed(n), "Tim");
    expect(named(lines)).toEqual(lines.map((_, i) => i));
  });

  it("typed script without full stops", () => {
    const { lines } = exactLines("I am calm\nI am strong\nI am here", "Tim");
    expect(named(lines)).toEqual([0, 1, 2]);
  });

  it("leaves a comma list and a proper noun as the listener typed them", () => {
    const { lines } = exactLines("I am calm. Paris is my home. I am brave, youthful, and free.", "Tim");
    expect(lines).toEqual(["You are calm, Tim.", "Paris is your home, Tim.", "Tim, you are brave, youthful, and free."]);
  });

  it("thins a model's name without damaging the sentence around it", () => {
    // Six sentences, so sentence 2 is not named.
    const lines = ["You open the door.", "You walk across the floor and into", "the warm hall that waits, Tim.", "You rest.", "You sit.", "You eat.", "You sleep."];
    const out = nameByCadence(lines, "Tim", { trim: true });
    expect(out[2]).toBe("the warm hall that waits.");
    expect(nameByCadence(["You wake.", "You, Tim, are calm.", "You sit.", "You eat.", "You walk.", "You sleep."], "Tim", { trim: true })[1])
      .toBe("You are calm.");
  });

  it("AI script, counting sentences that wrap over several lines", async () => {
    // Four sentences on twelve lines, and the writer's closing line makes five.
    const wrapped = SENTENCES.slice(0, 4).flatMap((s) => ["Deep down in your own heart today,", "you know that this is quietly true and", s]);
    const lines = await aiLines(wrapped, "Tim");
    const sentences = lines.join(" ").split(/(?<=\.) /);
    expect(sentences).toHaveLength(5);
    expect(sentences.every((s) => /\bTim\b/.test(s))).toBe(true);
  });
});

describe("NEV-1: a longer script names sentence 1, then about every third", () => {
  it("typed script of 12", () => {
    expectCadence(exactLines(typed(12), "Tim").lines);
  });

  it("AI script of 12, thinning names the writer put too close", async () => {
    const lines = await aiLines(SENTENCES.slice(0, 11).map((s, i) => (i % 2 ? s.replace(".", ", Tim.") : s)), "Tim");
    expect(lines).toHaveLength(12);
    expectCadence(lines);
  });

  it("counts sentences, not the lines a long one wraps onto", () => {
    const long = "I am calm and rested and ready for every single thing this bright day brings me.";
    const { lines } = exactLines(`${long} ${typed(11)}`, "Tim");
    const sentence: number[] = [];
    lines.reduce((n, l) => (sentence.push(n), n + (l.endsWith(".") ? 1 : 0)), 0);
    expect([...new Set(named(lines).map((i) => sentence[i]))]).toEqual([0, 3, 7, 9]);
  });
});

describe("NEV-1: no name in the Profile leaves the script unchanged", () => {
  it("typed script", () => {
    expect(exactLines("I am calm. I am strong.", "").lines).toEqual(["You are calm.", "You are strong."]);
  });

  it("AI script", async () => {
    const lines = await aiLines(SENTENCES, "");
    expect(lines.slice(0, SENTENCES.length)).toEqual(SENTENCES);
  });
});
