import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readScript } from "@/lib/api/client";
import { MAX_LINES, linesFromText } from "@/lib/library/model";
import { parseRerecord } from "@/lib/rerecord";
import { formatScriptLines } from "@/lib/script/formatLines";
import { cleanManifestation } from "@/lib/server/libraryDb";
import { createCreditsMock, createLimitsMock, createPaywallMock } from "./name-frequency-fixture";
import { VALID_SCRIPT } from "./helpers/valid-script";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/openrouter", () => ({ apiKey: () => "test-key", OPENROUTER: "https://model.test" }));
vi.mock("@/lib/server/accounts", () => ({ currentUser: async () => null }));
vi.mock("@/lib/server/ledger", () => ({ record: async () => undefined, estimateSpeech: async () => 0 }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));
vi.mock("@/lib/adult/tier", () => ({ isAdultTierUser: () => adult }));
vi.mock("@/lib/credits", () => createCreditsMock());
vi.mock("@/lib/server/paywall", () => createPaywallMock("user@test.com"));
vi.mock("@/lib/server/limits", () => createLimitsMock({
  standardTtsFallback: [],
  adultExplicitTtsProvider: "gemini-sulafat",
  adultTtsCandidates: [{ id: "gemini-sulafat", model: "google/gemini-3.8-flash-lite-tts", voice: "Sulafat", atomic: true }],
}));
vi.mock(import("@/lib/server/writer"), async (original) => {
  const writer = await original();
  return {
    ...writer,
    writeScript: async (opts) => useRealWriter ? writer.writeScript(opts) : script(),
    writeAdultScript: async (opts) => useRealWriter ? writer.writeAdultScript(opts) : { ok: true, script: script() },
  };
});
vi.mock("@/lib/server/tts", () => ({
  synthesize: async ({ lines }: { lines: string[] }) => ({
    ok: true, audio: new ArrayBuffer(8), mime: "audio/wav", sentChars: lines.join(" ").length,
    starts: lines.map((_, i) => i), lineEnds: lines.map((_, i) => i + 0.75),
  }),
}));

import { POST } from "@/app/api/manifest/route";

let adult: boolean;
let useRealWriter: boolean;
let writerLines: string[];
const script = () => ({ lines: formatScriptLines(writerLines.join("\n")), refrain: "You are calm.", source: "model" as const, model: "test-model" });

beforeEach(() => {
  adult = false;
  useRealWriter = false;
  writerLines = ["You are calm. You breathe out."];
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function create(body: { want?: string; scriptMode?: "exact" } = {}) {
  const res = await POST(new Request("http://localhost/api/manifest", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Neville-Voice-Contract": "fixed-v1" },
    body: JSON.stringify({ want: "I am calm.", voiceId: "gemini-sulafat", ...body }),
  }));
  expect(res.status).toBe(200);
  return { lines: readScript(res.headers.get("X-Script")), headers: res.headers };
}

it("puts generated sentences on separate timed lines in both voice paths", async () => {
  for (const useAdult of [false, true]) {
    adult = useAdult;
    const { lines, headers } = await create();
    expect(headers.get("X-Adult")).toBe(adult ? "1" : null);
    expect(lines).toEqual(["You are calm.", "You breathe out."]);
    expect(JSON.parse(headers.get("X-Line-Starts")!)).toEqual([0, 1]);
    expect(JSON.parse(headers.get("X-Line-Ends")!)).toEqual([0.75, 1.75]);
  }
});

it("detects sentences before the real standard and adult writers wrap phrases", async () => {
  useRealWriter = true;
  const second = "The warm golden sunlight fills the room.";
  const modelText = [`You breathe out. ${second}`, VALID_SCRIPT].join("\n");
  vi.stubGlobal("fetch", async (url: string) => url.endsWith("/models")
    ? Response.json({ data: [] })
    : Response.json({ choices: [{ message: { content: modelText } }] }));
  const results = [];
  for (const useAdult of [false, true]) {
    adult = useAdult;
    const result = await create();
    expect(result.headers.get("X-Adult")).toBe(adult ? "1" : null);
    results.push(result);
  }
  for (const { lines, headers } of results) {
    expect(lines.slice(0, 2)).toEqual(["You breathe out.", second]);
    expect(JSON.parse(headers.get("X-Line-Starts")!).slice(0, 2)).toEqual([0, 1]);
  }
});

it.each([false, true])("keeps generated dialogue and its attribution on one timed row (adult=%s)", async (useAdult) => {
  adult = useAdult;
  useRealWriter = true;
  const modelText = [
    "“Are you ready?” she asks. You nod.",
    '"Is the room warm?" he calls.',
    VALID_SCRIPT,
  ].join("\n");
  vi.stubGlobal("fetch", async (url: string) => url.endsWith("/models")
    ? Response.json({ data: [] })
    : Response.json({ choices: [{ message: { content: modelText } }] }));

  const { lines, headers } = await create();
  expect(headers.get("X-Adult")).toBe(adult ? "1" : null);
  expect(lines.slice(0, 3)).toEqual(["Are you ready? she asks.", "You nod.", "Is the room warm? he calls."]);
  expect(JSON.parse(headers.get("X-Line-Starts")!).slice(0, 3)).toEqual([0, 1, 2]);
});

const TEN_SENTENCES = [
  "You walk into the bright kitchen this morning.",
  "Warm light rests on the smooth oak table.",
  "You lift the blue cup with both hands.",
  "Fresh coffee steams softly against your bare face.",
  "A small bird sings outside the open window.",
  "Your shoulders drop and your chest feels light.",
  "The signed letter lies flat beside your plate.",
  "You read your own name in black ink.",
  "Your sister laughs and squeezes your left hand.",
  "You smile and taste the sweet warm bread.",
];

function stubModel(...replies: string[]) {
  let call = 0;
  vi.stubGlobal("fetch", async (url: string) => url.endsWith("/models")
    ? Response.json({ data: [] })
    : Response.json({ choices: [{ message: { content: replies[Math.min(call++, replies.length - 1)] } }] }));
}

it.each([false, true])("accepts ten sentences on seven model rows (adult=%s)", async (useAdult) => {
  adult = useAdult;
  useRealWriter = true;
  const s = TEN_SENTENCES;
  stubModel([`${s[0]} ${s[1]}`, `${s[2]} ${s[3]}`, `${s[4]} ${s[5]}`, ...s.slice(6)].join("\n"));
  const { lines, headers } = await create();
  expect(headers.get("X-Adult")).toBe(adult ? "1" : null);
  expect(lines).toEqual([...s, "It is done."]);
});

it.each([false, true])("accepts a one-row script and speaks its inline closing once (adult=%s)", async (useAdult) => {
  adult = useAdult;
  useRealWriter = true;
  stubModel([...TEN_SENTENCES, "It is done."].join(" "));
  expect((await create()).lines).toEqual([...TEN_SENTENCES, "It is done."]);
});

it.each([false, true])("retries a script whose sentences reach the row floor only by wrapping (adult=%s)", async (useAdult) => {
  adult = useAdult;
  useRealWriter = true;
  const thin = Array(7).fill("You carry the thin blue cup slowly across the cold stone kitchen floor.").join("\n");
  stubModel(`${thin} It is done.`, TEN_SENTENCES.join("\n"));
  expect((await create()).lines).toEqual([...TEN_SENTENCES, "It is done."]);
});

it("wraps before a title so it stays with the name", async () => {
  writerLines = ["You walk through the quiet garden to meet Dr. Rivera this morning."];
  expect((await create()).lines).toEqual(["You walk through the quiet garden to meet", "Dr. Rivera this morning."]);
});

it("ends a sentence after a dotted abbreviation only when the next sentence starts", async () => {
  const { lines } = await create({
    scriptMode: "exact",
    want: "I wake at 6 a.m. My room is quiet. I rise at 6 a.m. every day.",
  });
  expect(lines).toEqual(["You wake at 6 a.m.", "Your room is quiet.", "You rise at 6 a.m. every day."]);
});

it("keeps a quoted question with a lowercase attribution regardless of its verb", async () => {
  const { lines } = await create({ scriptMode: "exact", want: "“Ready?” she calls. “Now?” he wonders. You smile." });
  expect(lines).toEqual(["“Ready?” she calls.", "“Now?” he wonders.", "You smile."]);
});

it("keeps abbreviations, initials, decimals and grouped numbers intact in Exactly my words", async () => {
  const { lines } = await create({ scriptMode: "exact", want: "I see Dr. Rivera and J. Lee at 3.14. I count 1,250 stars." });
  expect(lines).toEqual(["You see Dr. Rivera and J. Lee at 3.14.", "You count 1,250 stars."]);
});

it("keeps closing quotes with punctuation and an attribution with its quote", async () => {
  const { lines } = await create({ scriptMode: "exact", want: "“Ready?” she asks. “Yes!” You smile." });
  expect(lines).toEqual(["“Ready?” she asks.", "“Yes!”", "You smile."]);
});

it("breaks long sentences at commas, dashes, conjunctions or word boundaries without dropping text", async () => {
  writerLines = [
    "You feel the weight leave your shoulders, and your breathing grows even — then every sound drifts away into the quiet.",
    "You notice the sunlight on your hands and welcome this quiet space.",
    "Clear soft bright warm still calm light moves slowly past sleeping houses.",
  ];
  const { lines } = await create();
  expect(lines).toEqual([
    "You feel the weight leave your shoulders,",
    "and your breathing grows even —",
    "then every sound drifts away into the quiet.",
    "You notice the sunlight on your hands",
    "and welcome this quiet space.",
    "Clear soft bright warm still calm light moves slowly",
    "past sleeping houses.",
  ]);
  expect(lines.join(" ")).toBe(writerLines.join(" "));
});

it("keeps dense scripts saveable without losing any text", async () => {
  writerLines = [Array.from({ length: MAX_LINES + 1 }, (_, i) => `Day ${i + 1}.`).join(" ")];
  const { lines } = await create();
  const saved = cleanManifestation({ title: "Daily", lines }, "existing-id");
  expect(saved?.lines).toHaveLength(MAX_LINES);
  expect(saved?.lines.join(" ")).toBe(writerLines[0]);
});

it("does not reflow an existing script when the listener loads and resaves it", async () => {
  const { lines: created } = await create();
  const existing = { title: "Saved", lines: writerLines };
  expect(cleanManifestation(existing, "existing-id")?.lines).toEqual(["You are calm. You breathe out."]);
  expect(created).toEqual(["You are calm.", "You breathe out."]);
});

it("keeps the listener's own line breaks and multi-sentence rows on re-record", async () => {
  const { lines: originalLines } = await create();
  const edited = "You are calm. You breathe out.\nAnd you rest.";
  const parsed = parseRerecord({ originalLines, lines: linesFromText(edited) }, 800);
  expect(parsed.ok && parsed.value.lines.join("\n")).toBe(edited);
  expect(parsed.ok && parsed.value.originalLines).toEqual(["You are calm.", "You breathe out."]);
});
