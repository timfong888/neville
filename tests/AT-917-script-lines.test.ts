import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readScript } from "@/lib/api/client";
import { MAX_LINES, linesFromText } from "@/lib/library/model";
import { parseRerecord } from "@/lib/rerecord";
import { cleanManifestation } from "@/lib/server/libraryDb";
import { createCreditsMock, createLimitsMock, createPaywallMock } from "./name-frequency-fixture";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/openrouter", () => ({ apiKey: () => "test-key" }));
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
vi.mock("@/lib/server/writer", () => ({
  writeScript: async () => script(),
  writeAdultScript: async () => ({ ok: true, script: script() }),
}));
vi.mock("@/lib/server/tts", () => ({
  synthesize: async ({ lines }: { lines: string[] }) => ({
    ok: true, audio: new ArrayBuffer(8), mime: "audio/wav", sentChars: lines.join(" ").length,
    starts: lines.map((_, i) => i), lineEnds: lines.map((_, i) => i + 0.75),
  }),
}));

import { POST } from "@/app/api/manifest/route";

let adult: boolean;
let writerLines: string[];
const script = () => ({ lines: writerLines, refrain: "You are calm.", source: "model", model: "test-model" });

beforeEach(() => {
  adult = false;
  writerLines = ["You are calm. You breathe out."];
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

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
