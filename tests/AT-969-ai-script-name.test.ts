// NEV-85 (#969): a model-written script says the first name in its first sentence.
// The writer may leave it out, and the name pass is skipped when the writer
// spends the whole script budget, so neither can be relied on.
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { segmentLines } from "@/lib/speech/pauses";

vi.mock("server-only", () => ({}));
vi.mock("@/config/limits.json", async () => {
  const actual = await vi.importActual<{ default: Record<string, unknown> }>("@/config/limits.json");
  return { default: { ...actual.default, scriptModels: ["writer"], vetModels: ["namer"], titleModel: "" } };
});

const BODY = [
  "You open the door and step inside.",
  "Warm light rests on the wooden floor.",
  "Your shoulders drop as the room settles.",
  "You hear laughter from the kitchen, Tim.",
  "The table is set for your friends.",
  "A chair waits where you like it.",
  "You taste the bread and it is warm.",
  "Your chest is loose and your breath slow.",
  "This home is yours and you know it.",
  "You lean back and watch the evening come.",
];

let server: Server;
let script: string[] = BODY;
/** How the writer answers after its first reply: again, or never. */
let hangAfterFirst = false;
let writerCalls = 0;
let namerCalls = 0;

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url?.startsWith("/models")) return res.end(JSON.stringify({ data: [{ id: "writer" }, { id: "namer" }] }));
    let body = "";
    req.on("data", (d: Buffer) => { body += d.toString(); });
    req.on("end", () => {
      const { model } = JSON.parse(body) as { model: string };
      if (model === "namer") {
        namerCalls++;
        return res.writeHead(500).end();
      }
      if (writerCalls++ > 0 && hangAfterFirst) return;
      res.end(JSON.stringify({ choices: [{ message: { content: script.join("\n") } }] }));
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

const write = async (lines: string[], opts: { hang?: boolean; name?: string } = {}) => {
  script = lines;
  hangAfterFirst = opts.hang ?? false;
  writerCalls = 0;
  namerCalls = 0;
  // Imported here because openrouter.ts reads OPENROUTER_BASE_URL at load.
  const { writeScript } = await import("@/lib/server/writer");
  return writeScript({ key: "k", want: "a home of my own", name: opts.name ?? "Tim", variant: 0, timeoutMs: opts.hang ? 600 : 10_000 });
};
const named = (lines: string[]) => lines.map((l, i) => (/\bTim\b/.test(l) ? i : -1)).filter((i) => i >= 0);

describe("#969: an AI script says the first name in its first sentence", () => {
  it("when the writer uses the whole budget and the name pass never runs", async () => {
    const result = await write(BODY, { hang: true });
    expect(namerCalls).toBe(0);
    expect(result.source).toBe("model");
    expect(result.lines[0]).toBe("You open the door and step inside, Tim.");
    // The writer's name sat where sentence 1's does, so it moves to the other end.
    expect(result.lines[3]).toBe("Tim, you hear laughter from the kitchen.");
  });

  it("when the writer leaves the name out and the name pass fails", async () => {
    const result = await write(BODY.map((l) => l.replace(", Tim", "")));
    expect(result.lines[0]).toContain("Tim");
    for (const i of named(result.lines)) expect(named(result.lines)).not.toContain(i + 1);
  });

  it("never names two lines in a row", async () => {
    const lines = [...BODY];
    lines[1] = "Tim, warm light rests on the floor.";
    lines[3] = BODY[3].replace(", Tim", "");
    const result = await write(lines, { hang: true });
    expect(result.lines[0]).toContain("Tim");
    expect(result.lines[1]).toBe("Warm light rests on the floor.");
  });

  it("keeps a full first line within one spoken segment", async () => {
    const lines = [...BODY];
    lines[0] = "You open the old blue door and step inside.";
    const result = await write(lines, { hang: true });
    expect(result.lines[0]).toBe("You open the old blue door and step inside, Tim.");
    expect(segmentLines([result.lines[0]], 0, undefined, "Tim")).toHaveLength(1);
  });

  it("uses the opening of a sentence that wraps when its last line is full", async () => {
    const lines = ["You open the door and step", "into the hall that is yours from this day.", ...BODY.slice(1)];
    const result = await write(lines, { hang: true });
    expect(result.lines[0]).toBe("Tim, you open the door and step");
    expect(result.lines[1]).toBe(lines[1]);
  });

  it("adds nothing to a first sentence that already says it", async () => {
    const lines = ["Tim, you open the door and step inside.", ...BODY.slice(1)];
    const result = await write(lines, { hang: true });
    expect(result.lines[0]).toBe(lines[0]);
  });

  it("adds nothing without a known name", async () => {
    const result = await write(BODY, { hang: true, name: "" });
    expect(result.lines.slice(0, BODY.length)).toEqual(BODY);
  });
});
