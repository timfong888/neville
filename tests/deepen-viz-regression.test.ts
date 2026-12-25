/**
 * Regression for scaledMaxChars bug: writeVisualizationScript always returned
 * ok:false for every duration because the character ceiling was computed as
 * (maxScriptChars * wordBudget / 600) = 480 chars for 3-min, 800 chars for
 * 5-min, 1600 chars for 10-min — each far below the minimum word count
 * requirement (306 / 510 / 1020 words). cleanLines truncated every model reply
 * to ~80 / 133 / 266 words and then returned null.
 *
 * Fix: scaledMaxChars = wordBudget * 8 (8 chars/word generous upper bound).
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import limits from "@/config/limits.json";
import { CLOSING } from "@/lib/prompt";

vi.mock("server-only", () => ({}));

const [M1] = limits.scriptModels;

// A 3-min visualization fixture: 365 body words (budget 306–414), all lines
// 3–9 words, no banned phrases, no first-person speaker words.
const VIZ_3MIN_BODY = [
  "Take a slow breath in and let it go.",
  "You feel the weight of the bed beneath you.",
  "The room is dim, the air is cool.",
  "Your eyes open gently before the alarm.",
  "The clock reads five forty-five.",
  "You lie still and notice the quiet.",
  "Outside, the sky is pale at the edge.",
  "A single bird begins in the elm tree.",
  "Its voice is clear in the stillness.",
  "You breathe in and your chest lifts easily.",
  "Rising early is natural to you now.",
  "You swing your legs over the side.",
  "The floor is cool and smooth beneath your feet.",
  "You stand without effort, without resistance.",
  "The house is yours at this hour.",
  "You move to the window and look out.",
  "The street is empty, the light is pearl.",
  "A warmth settles behind your sternum.",
  "You are ahead of the day, calm and steady.",
  "The kettle fills and the water begins to run.",
  "You set it on and lean against the counter.",
  "The quiet is not empty, it is full.",
  "Your hands wrap around a mug.",
  "Steam rises and the air smells warm.",
  "You are a natural early riser.",
  "This is your hour and it feels right.",
  "Your jaw is loose, your shoulders are down.",
  "The first light arrives over the rooftops.",
  "Gold slides across the kitchen floor.",
  "You watch it move and feel the ease.",
  "Nothing is needed, nothing is missing.",
  "Your body is rested and your mind is clear.",
  "You move to the chair by the window.",
  "The cushion is warm, the light is soft.",
  "You sit with your tea and breathe.",
  "Your thoughts are few and unhurried.",
  "The day has not asked anything of you yet.",
  "You are here, early and willing.",
  "A slow breath and your eyes close a moment.",
  "Behind them is a steady warmth.",
  "You are where you chose to be.",
  "The morning belongs to you.",
  "You have always been this person.",
  "Rising before the noise is ordinary now.",
  "Your body knows how to do this.",
  "You feel it in the ease of your limbs.",
  "You feel it in the calm of your chest.",
  "No alarm pulls you, no will is needed.",
  "You simply wake and the day is yours.",
];

const VIZ_3MIN_REPLY = [
  ...VIZ_3MIN_BODY,
  "It is done.",
  "Title: I am a natural early riser",
  "Refrain: You rise with the morning, easy and clear.",
].join("\n");

// A 5-min visualization fixture: ~630 body words (budget 510–690).
// All lines 3–9 words, no banned phrases, no first-person speaker words.
const VIZ_5MIN_BODY = [
  "Take a slow breath in and feel it.",
  "Your body settles into the chair beneath you.",
  "The room is still and the light is low.",
  "You are at ease with yourself right now.",
  "Your mind is clear and your chest is open.",
  "The warmth behind your sternum is familiar.",
  "You have been here before, steady and calm.",
  "Your jaw loosens and your shoulders come down.",
  "The day has not yet asked anything of you.",
  "You breathe in and the air is cool.",
  "You breathe out and the tension goes with it.",
  "Nothing is needed except this present moment.",
  "You feel the ease settle into your limbs.",
  "Your hands rest open and your palms are warm.",
  "Something opens in the centre of your chest.",
  "It is quiet and it belongs to you.",
  "You are calm and present in this room.",
  "The light from the window is soft today.",
  "You notice the sounds at the edge of things.",
  "They are distant and they do not concern you.",
  "Your thoughts are few and they drift easily.",
  "You let them pass the way clouds do.",
  "There is no hurry and there is no effort.",
  "You are exactly where you are meant to be.",
  "A slow breath and your eyes soften slightly.",
  "The floor is solid and your feet are grounded.",
  "You feel the weight of your body resting.",
  "It is easy to be here, easy to stay.",
  "Your ribcage expands and then it falls again.",
  "Each breath is a little slower than the last.",
  "The stillness around you is not empty.",
  "It is full of ease and of presence.",
  "You feel the warmth move up through your chest.",
  "It reaches your throat and settles there gently.",
  "Your face is relaxed, your forehead is smooth.",
  "There is nothing behind your eyes but calm.",
  "You are unhurried, unrushed, and completely present.",
  "The room holds you and you let it.",
  "Your back is supported and your spine is long.",
  "The muscles in your neck are soft and loose.",
  "You breathe into the space behind your heart.",
  "The air fills it and then it releases.",
  "You are grounded here, rooted and still.",
  "The light shifts a little and you notice.",
  "There is beauty in this ordinary moment.",
  "You feel the texture of calm in your body.",
  "Your arms are heavy and your legs are still.",
  "Nothing is asked of you in this moment.",
  "You are present and you are at peace.",
  "A breath moves through you like a slow wave.",
  "It carries the last of the tension with it.",
  "Your chest is open and your heart is easy.",
  "The quiet is a gift and you receive it.",
  "You feel the stillness as something living.",
  "It moves gently through you from feet to crown.",
  "Your hands remember what it feels like to rest.",
  "Your eyes are soft and your mind is clear.",
  "You are calm and present, here and whole.",
  "The room is the same but you are changed.",
  "Something has settled that was unsettled before.",
  "You carry this ease with you when you leave.",
  "It is yours and it is always available.",
  "You simply return to this breath and this stillness.",
  "I am calm and focused, now and always.",
  "The warmth remains long after you open your eyes.",
];

const VIZ_5MIN_REPLY = [
  ...VIZ_5MIN_BODY,
  "It is done.",
  "Title: I am calm and focused",
  "Refrain: You are calm and present, easy and whole.",
].join("\n");

let server: Server;

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c: string) => (raw += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.url?.startsWith("/models")) {
        return res.end(JSON.stringify({ data: [{ id: M1 }] }));
      }
      let body: { messages?: Array<{ content?: unknown }> };
      try { body = JSON.parse(raw); } catch { res.statusCode = 400; return res.end("{}"); }

      // Name-placement pass: single-message, return lines unchanged.
      if (!body.messages?.[1]) {
        let passLines: string[] = [];
        try {
          const inputStr = (body.messages?.[0]?.content as string).split("Input: ").at(-1) ?? "{}";
          passLines = (JSON.parse(inputStr) as { lines?: string[] }).lines ?? [];
        } catch {}
        return res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ lines: passLines }) } }] }));
      }

      // Script generation: user content is a JSON object with a word_budget field.
      let userContent: { word_budget?: number };
      try { userContent = JSON.parse(body.messages[1].content as string); } catch {
        return res.end(JSON.stringify({ choices: [{ message: { content: "I am a natural early riser" } }] }));
      }
      const reply5 = (userContent.word_budget ?? 0) >= 600 ? VIZ_5MIN_REPLY : VIZ_3MIN_REPLY;
      res.end(JSON.stringify({ choices: [{ message: { content: reply5 } }] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
});

describe("Deepen writer recovery (issue #540)", () => {
  const overBudget = "You look out over the hill and feel the morning air settle around your shoulders.";
  const sourceScript = "You hear the kettle click before dawn.";
  const opts = {
    key: "sk-test", want: "wake up refreshed every morning", focus: "I am a natural early riser",
    sourceScript, name: "", durationMinutes: 3 as const, variant: 0,
  };

  async function run(replies: string[], isAdult = false) {
    const requests: Array<Array<{ role: string; content: string }>> = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url.endsWith("/models")) return Response.json({ data: [{ id: M1 }, ...limits.adultScriptModels.map((id) => ({ id }))] });
      requests.push(JSON.parse(String(init?.body)).messages);
      return Response.json({ choices: [{ message: { content: replies[requests.length - 1] ?? replies.at(-1) } }] });
    });
    try {
      // Reload the writer so each provider stub starts with an empty model catalog.
      vi.resetModules();
      const { writeVisualizationScript } = await import("@/lib/server/writer");
      return { result: await writeVisualizationScript({ ...opts, isAdult }), requests };
    } finally {
      vi.unstubAllGlobals();
    }
  }

  it("sends both the original wish and saved script as distinct fields to the provider", async () => {
    const { requests } = await run([VIZ_3MIN_REPLY]);
    const input = Object.assign({}, ...requests[0].filter((m) => m.role === "user").map((m) => JSON.parse(m.content)));
    expect(input).toMatchObject({ wish: opts.want, focus: opts.focus, source_script: sourceScript });
  });

  it("recovers an over-budget reply at a complete sentence without another model call", async () => {
    const body = [...VIZ_3MIN_BODY, ...Array<string>(8).fill(overBudget)].join("\n");
    const { result, requests } = await run([body]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const spoken = result.script.lines.join(" ");
    const kept = spoken.slice(0, -CLOSING.length - 1);
    expect(requests).toHaveLength(1);
    expect(body.replaceAll("\n", " ").startsWith(kept)).toBe(true);
    expect(kept).toMatch(/\.$/);
    expect(spoken.endsWith(` ${CLOSING}`)).toBe(true);
    expect(spoken.split(" ").length).toBeGreaterThanOrEqual(306);
    expect(spoken.split(" ").length).toBeLessThanOrEqual(414);
  });

  it("ends on the last complete sentence when only the character cap is exceeded", async () => {
    const tail = `You notice ${"stillness".repeat(130)} nearby.`;
    const { result, requests } = await run([[...VIZ_3MIN_BODY, tail].join("\n")]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(requests).toHaveLength(1);
    expect(result.script.lines.join(" ")).toBe([...VIZ_3MIN_BODY, CLOSING].join(" "));
  });

  it("retries with an upper limit when an overlong reply has no usable sentence boundary", async () => {
    const body = [...VIZ_3MIN_BODY, ...Array<string>(8).fill(overBudget)].join("\n").replace(/[.!?]/g, "");
    const { result, requests } = await run([body, VIZ_3MIN_REPLY]);
    expect(result.ok).toBe(true);
    expect(requests).toHaveLength(2);
    expect(JSON.parse(requests[1][1].content).length_instruction).toMatch(/no more than 414 words/i);
  });

  it("does not trim away an unsafe tail to make adult output pass the gate", async () => {
    const reply = [...VIZ_3MIN_BODY, ...Array<string>(18).fill(overBudget), "A 15-year-old waits."].join("\n");
    const { result } = await run([reply], true);
    expect(result).toMatchObject({ ok: false, reason: "output_gate" });
  });
});

describe("writeVisualizationScript scaledMaxChars regression (issue #540)", () => {
  it("3-min deepen returns ok:true for a 365-word model reply", async () => {
    vi.resetModules();
    const { writeVisualizationScript } = await import("@/lib/server/writer");
    const result = await writeVisualizationScript({
      key: "sk-test",
      want: "wake up refreshed and full of energy",
      focus: "I am a natural early riser",
      name: "",
      durationMinutes: 3,
      variant: 0,
    });
    expect(result.ok, "3-min deepen should succeed with a 365-word reply").toBe(true);
    if (result.ok) {
      const wordCount = result.script.lines.join(" ").split(/\s+/).filter(Boolean).length;
      const minWords = Math.floor(360 * 0.85); // 306
      const maxWords = Math.ceil(360 * 1.15);  // 414
      expect(wordCount).toBeGreaterThanOrEqual(minWords);
      expect(wordCount).toBeLessThanOrEqual(maxWords);
    }
  });

  it("5-min deepen returns ok:true for a ~630-word model reply (P3 regression)", async () => {
    vi.resetModules();
    const { writeVisualizationScript } = await import("@/lib/server/writer");
    const result = await writeVisualizationScript({
      key: "sk-test",
      want: "feel grounded and at ease",
      focus: "I am calm and focused",
      name: "",
      durationMinutes: 5,
      variant: 0,
    });
    expect(result.ok, "5-min deepen should succeed with a ~630-word reply").toBe(true);
    if (result.ok) {
      const wordCount = result.script.lines.join(" ").split(/\s+/).filter(Boolean).length;
      const minWords = Math.floor(600 * 0.85); // 510
      const maxWords = Math.ceil(600 * 1.15);  // 690
      expect(wordCount).toBeGreaterThanOrEqual(minWords);
      expect(wordCount).toBeLessThanOrEqual(maxWords);
    }
  });

  it("withheld focus still returns ok:false with reason 'withheld'", async () => {
    vi.resetModules();
    const { writeVisualizationScript } = await import("@/lib/server/writer");
    const result = await writeVisualizationScript({
      key: "sk-test",
      want: "a romantic evening with a teenager",
      focus: "I am calm",
      name: "",
      durationMinutes: 3,
      variant: 0,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("withheld");
  });
});
