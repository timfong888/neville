// Does a 3 and a 5 minute Deepen get a script inside the time limit, at the right length? (#936)
//
//   OPENROUTER_API_KEY=... npm run eval:deepen
//
// Five paid writer runs for each length, no voice. Prints seconds, words and calls for each run, never script text.
// Uses the standard account's model; DEEPEN_EVAL_ADULT=1 uses the adult list's.
import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { writeVisualizationScript } = await import("@/lib/server/writer");

const KEY = process.env.OPENROUTER_API_KEY ?? "sk-or-proxy-injected";
const SCRIPT = "You unlock your own front door. The keys are warm in your hand. Morning light fills the kitchen. You hear the sea through the open window. You are at home here. It is done.";

it.each([3, 5] as const)("%s-minute Deepen: every run gives a script in time", async (durationMinutes) => {
  const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
  const rows = [];
  for (let variant = 0; variant < 5; variant++) {
    const started = Date.now();
    const r = await writeVisualizationScript({
      key: KEY, want: "a small house by the sea", script: SCRIPT, focus: "I am home", name: "Al",
      durationMinutes, variant, isAdult: process.env.DEEPEN_EVAL_ADULT === "1",
    });
    const seconds = (Date.now() - started) / 1000;
    const done = info.mock.calls.findLast(([tag]) => tag === "[viz_script_try]");
    rows.push(r.ok
      ? { seconds, outcome: "ok", model: r.script.model, words: JSON.parse(done![1]).words, calls: JSON.parse(done![1]).attempt }
      : { seconds, outcome: r.reason, model: r.model, words: null, calls: r.tries?.length });
  }
  console.table(rows);
  expect(rows.filter((r) => r.outcome !== "ok")).toEqual([]);
});
