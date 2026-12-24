// AT-1 (issue 397): Compare Haiku 5.5 vs grok-4.6 for "I AM" title generation.
// Runs 20 sample affirmation scripts through both models.
// Measures: format pass rate, cost per title, latency.
//
//   OPENROUTER_API_KEY=... npm run eval:titles
//
import { writeFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { TitleResult } from "@/lib/server/titleWriter";
import { writeScript } from "@/lib/server/writer";

vi.mock("server-only", () => ({}));

const KEY = process.env.OPENROUTER_API_KEY ?? "sk-or-proxy-injected";

const HAIKU_MODEL = "anthropic/claude-haiku-5.5";
const GROK_MODEL = "x-ai/grok-4.6";

// 20 representative affirmation scripts (excerpts, real-script shape).
const SAMPLE_SCRIPTS: string[][] = [
  [
    "You breathe slowly and feel the stillness around you.",
    "The balance in your account has climbed again this morning.",
    "You set the phone face-down without checking again.",
    "A quiet ease settles deep in your chest.",
    "The numbers confirm what you already know.",
    "Wealth is ordinary now — expected, unremarkable.",
    "You open the drawer and the keys are yours.",
    "It is done.",
  ],
  [
    "The door opens and the light is warm and gold.",
    "You step inside and smell the cedar and the sea.",
    "This is simply yours now — the floor, the view, the quiet.",
    "You set your bag down without hurrying.",
    "A slow breath fills your lungs and releases.",
    "The house by the sea is yours.",
    "You stand at the window and the horizon is calm.",
    "It is done.",
  ],
  [
    "She is across the table and her eyes find yours.",
    "The talk moves without effort or hesitation.",
    "You hear your own laugh rise easily.",
    "Her hand rests near yours on the white cloth.",
    "The warmth between you is ordinary now.",
    "Love is here and it is real.",
    "You look at each other and no words are needed.",
    "It is done.",
  ],
  [
    "You take the stairs and your legs carry you easily.",
    "No tightness, no thought of stopping mid-step.",
    "You breathe full and slow at the top.",
    "The strength is ordinary now, expected.",
    "Your body moves without protest or effort.",
    "Health runs through you like clear water.",
    "You are whole and you feel it.",
    "It is done.",
  ],
  [
    "You open the laptop and the words come.",
    "The chapter is finished and you read it back slowly.",
    "Your name is on the cover and the page is real.",
    "A friend holds the book and smiles at you.",
    "You wrote it and it is here.",
    "The book exists and it is yours.",
    "You close the laptop and sit with the quiet satisfaction.",
    "It is done.",
  ],
  [
    "You stand at the podium and the room goes quiet.",
    "The first sentence comes out clear and steady.",
    "Your voice is calm and the words carry.",
    "You can feel your feet on the floor.",
    "The audience is with you.",
    "You speak with ease and they lean forward.",
    "Confidence is here — not borrowed, yours.",
    "It is done.",
  ],
  [
    "You close your eyes and the room is cool and still.",
    "Your breath slows without effort or trying.",
    "The sheets are soft and the weight of the day lifts.",
    "Sleep comes easily — deep and long and quiet.",
    "You drift without thought and the night holds you gently.",
    "Rest is yours now.",
    "Your body knows how to rest.",
    "It is done.",
  ],
  [
    "The letter is open on the table and the words are clear.",
    "Your name is on it and the job is yours.",
    "You read it twice and the feeling is real.",
    "A slow exhale — steady, not surprised.",
    "You were ready and they knew it.",
    "The work you do is valued and seen.",
    "You close the letter and start planning.",
    "It is done.",
  ],
  [
    "Your sister is across from you and she is laughing.",
    "The table between you is small and warm.",
    "You reach across and squeeze her hand once.",
    "The old tension is gone — something lighter is here.",
    "You talk easily like you used to.",
    "The love between you is real and it held.",
    "You leave and you feel it in your chest.",
    "It is done.",
  ],
  [
    "You step onto the platform and your legs feel light.",
    "The first mile is easy and the air is clear.",
    "You find your pace and you hold it.",
    "The finish line comes up slowly and you cross it steady.",
    "Your lungs are full and your stride is sure.",
    "The race is finished and your body carried you.",
    "You stand still for a moment and breathe.",
    "It is done.",
  ],
  [
    "The office is quiet and the light comes in low.",
    "Your name is on the door and the desk is yours.",
    "You sit and the work begins without resistance.",
    "The team comes in and the meeting is clear.",
    "You lead it and the room stays with you.",
    "The business is running and it is real.",
    "You built this and you feel it.",
    "It is done.",
  ],
  [
    "You wake before the alarm and your mind is calm.",
    "No list, no weight — just the morning and the light.",
    "You move through the house without rushing.",
    "The coffee is warm and the moment is yours.",
    "Peace is not something you are reaching for.",
    "It is already here and it has always been.",
    "You sit with it and breathe.",
    "It is done.",
  ],
  [
    "Your father is on the phone and his voice is warm.",
    "He says what you needed to hear years ago.",
    "The silence between the sentences is easy.",
    "You say what you think and he listens.",
    "The relationship is healed and it is real.",
    "Something old between you is gone.",
    "You hang up and the feeling stays.",
    "It is done.",
  ],
  [
    "The gallery wall holds your work and the room is full.",
    "A stranger stands in front of a piece and does not move.",
    "You watch from across the room.",
    "Your art is here in the world and people see it.",
    "The craft is yours and it is enough.",
    "You made this and it matters.",
    "You breathe it in slowly.",
    "It is done.",
  ],
  [
    "The suitcase is in the hall and the passport is ready.",
    "You step outside and the air is different.",
    "The street is new and the light is unfamiliar in the best way.",
    "You have no plan and you are not afraid.",
    "Adventure is here and you walked into it.",
    "The world is open and you belong in it.",
    "You smile without knowing why.",
    "It is done.",
  ],
  [
    "The screen shows the results and your name is first.",
    "You read it and the feeling is quiet.",
    "Years of work are here in one number.",
    "The certification is real and it is yours.",
    "You worked for this and it shows.",
    "Knowledge is yours — earned and held.",
    "You close the tab and sit with it.",
    "It is done.",
  ],
  [
    "Your body is at a healthy weight and it shows.",
    "The mirror is neutral — no flinch, no judgment.",
    "You move through the day and nothing hurts.",
    "Food is easy now — simple and nourishing.",
    "Your body knows what it needs.",
    "Health is ordinary and expected.",
    "You feel it from the inside out.",
    "It is done.",
  ],
  [
    "The debt is gone and the number on the screen is clear.",
    "You check the balance once and close the app.",
    "No weight on the chest at the end of the month.",
    "Bills are paid and there is still more.",
    "Freedom is here — quiet and real.",
    "Financial ease is yours now.",
    "You breathe without counting.",
    "It is done.",
  ],
  [
    "The meditation is finished and the room is very still.",
    "You sit with your hands open in your lap.",
    "No thought stays long enough to hook you.",
    "The mind is quiet and the breath is easy.",
    "Stillness is not something you reach for.",
    "It is already here — it always was.",
    "You open your eyes slowly.",
    "It is done.",
  ],
  [
    "The contract is signed and the first client is yours.",
    "You read the message and your breathing is steady.",
    "This is what you built toward and it arrived.",
    "The business is live and people are paying.",
    "You did the work and it was enough.",
    "Success is here and it is ordinary.",
    "You move to the next task without ceremony.",
    "It is done.",
  ],
];

type Run = {
  script: number;
  model: string;
  title: string;
  formatPass: boolean;
  costUsd: number | undefined;
  latencyMs: number;
};

async function callModel(
  lines: string[],
  model: string,
): Promise<TitleResult> {
  const { generateIAmTitle } = await import("@/lib/server/titleWriter");
  return generateIAmTitle({ key: KEY, lines, model, attemptId: `eval-${model}-${Date.now()}` });
}

function summarise(runs: Run[], model: string): string {
  const rows = runs.filter((r) => r.model === model);
  const passed = rows.filter((r) => r.formatPass).length;
  const costs = rows.map((r) => r.costUsd).filter((c): c is number => c != null);
  const avgCost = costs.length ? costs.reduce((a, b) => a + b, 0) / costs.length : null;
  const lats = rows.map((r) => r.latencyMs).sort((a, b) => a - b);
  const p50 = lats[Math.floor(lats.length * 0.5)] ?? 0;
  const p90 = lats[Math.floor(lats.length * 0.9)] ?? 0;
  return `${passed}/${rows.length} pass | avg cost $${avgCost != null ? (avgCost * 1000).toFixed(4) + "m" : "n/a"} | p50 ${p50}ms | p90 ${p90}ms`;
}

const RESULTS: Run[] = [];

describe("issue #538: titles from real script generation", () => {
  it("gives at least nine of ten wishes a first-person belief title", async () => {
    const wishes = [
      "I want to wake up energized",
      "I want to sleep deeply through the night",
      "I want to feel confident speaking in public",
      "I want a loving relationship",
      "I want to feel at home in my body",
      "I want my business to thrive",
      "I want to finish writing my book",
      "I want financial freedom",
      "I want to feel calm each day",
      "I want to run a marathon",
    ];
    const fallbackIds = new Set<string>();
    const warn = vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      if (args[0] === "[title_fallback]" && typeof args[1] === "string") {
        const event = JSON.parse(args[1]) as { attempt_id?: string };
        if (event.attempt_id) fallbackIds.add(event.attempt_id);
      }
    });
    try {
      const results = await Promise.all(wishes.map(async (want, index) => {
        const attemptId = `eval-538-${index}-${Date.now()}`;
        return { want, attemptId, script: await writeScript({ key: KEY, want, name: "", variant: 0, attemptId }) };
      }));
      const failures = results.filter(({ script, attemptId }) =>
        script.source !== "model" || !script.title || fallbackIds.has(attemptId) ||
        !/^(?:I\b|my\b.+\b(?:is|are)\b)/i.test(script.title),
      );
      expect(results.length - failures.length, failures.map(({ want, script }) => `${want}: ${script.title ?? script.source}`).join("\n")).toBeGreaterThanOrEqual(9);
    } finally {
      warn.mockRestore();
    }
  }, 120_000);
});

describe("AT-1 (397): title eval – 20 scripts, Haiku 5.5 vs grok-4.6", () => {
  for (let i = 0; i < SAMPLE_SCRIPTS.length; i++) {
    const lines = SAMPLE_SCRIPTS[i];
    for (const model of [HAIKU_MODEL, GROK_MODEL]) {
      it(`script ${i + 1} · ${model.split("/").pop()}`, async () => {
        const { validateIAmTitle } = await import("@/lib/server/titleWriter");
        const result = await callModel(lines, model);
        const formatPass = validateIAmTitle(result.title);
        RESULTS.push({ script: i + 1, model, title: result.title, formatPass, costUsd: result.costUsd, latencyMs: result.latencyMs });
        expect(result.title).toMatch(/^I AM /);
        expect(formatPass).toBe(true);
      });
    }
  }

  it("writes results table to evals/titles.snapshot.md", async () => {
    const { validateIAmTitle } = await import("@/lib/server/titleWriter");
    const haikuSummary = summarise(RESULTS, HAIKU_MODEL);
    const grokSummary = summarise(RESULTS, GROK_MODEL);

    const rows = RESULTS.map((r) => {
      const short = r.title.length > 40 ? r.title.slice(0, 37) + "…" : r.title;
      const pass = r.formatPass ? "✅" : "❌";
      const cost = r.costUsd != null ? `$${(r.costUsd * 1000).toFixed(4)}m` : "n/a";
      return `| ${r.script} | ${r.model.split("/").pop()} | ${pass} | ${short} | ${cost} | ${r.latencyMs}ms |`;
    });

    const md = [
      `# Title eval – issue #397`,
      ``,
      `## Summary`,
      ``,
      `| Model | Format pass rate | Avg cost/title | p50 latency | p90 latency |`,
      `|---|---|---|---|---|`,
      `| \`${HAIKU_MODEL}\` | ${haikuSummary} |`,
      `| \`${GROK_MODEL}\` | ${grokSummary} |`,
      ``,
      `## Per-script results`,
      ``,
      `| # | Model | Pass | Title | Cost | Latency |`,
      `|---|---|---|---|---|---|`,
      ...rows,
      ``,
      `Generated ${new Date().toISOString()}`,
    ].join("\n");

    writeFileSync(new URL("titles.snapshot.md", import.meta.url).pathname, md);
    console.log("\n---\n" + md + "\n---\n");

    // All 20 must pass for Haiku (the default model).
    const haikuRows = RESULTS.filter((r) => r.model === HAIKU_MODEL);
    const allPass = haikuRows.every((r) => r.formatPass);
    expect(allPass).toBe(true);
  });
});
