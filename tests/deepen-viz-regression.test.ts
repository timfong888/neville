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

      // Title generation call: plain text content, not JSON.
      let userContent: unknown;
      try { userContent = JSON.parse(body.messages[1].content as string); } catch {
        return res.end(JSON.stringify({ choices: [{ message: { content: "I am a natural early riser" } }] }));
      }
      void userContent;
      res.end(JSON.stringify({ choices: [{ message: { content: VIZ_3MIN_REPLY } }] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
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

  it("scaledMaxChars for 5-min (4800) is not the gating failure — 365 words < 510 floor passes the char ceiling", async () => {
    // Before the fix: scaledMaxChars=800 truncated 365 words to ~133 words (<510 floor) → cleanLines null → no_model.
    // After the fix: scaledMaxChars=4800 lets all 365 words through cleanLines, but 365<510 still fails cleanLines floor.
    // Both paths produce no_model — but after the fix the ceiling is not the cause.
    // This test just documents the behaviour; the regression is captured by the 3-min test above.
    vi.resetModules();
    const { writeVisualizationScript } = await import("@/lib/server/writer");
    const result = await writeVisualizationScript({
      key: "sk-test",
      want: "wake up refreshed and full of energy",
      focus: "I am a natural early riser",
      name: "",
      durationMinutes: 5,
      variant: 0,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("no_model");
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
