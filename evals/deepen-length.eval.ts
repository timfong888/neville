// Does a 3 and a 5 minute Deepen get a script in time, at the right length (#936)? Ten runs, 10 to 20 paid writer calls, no voice:
//   OPENROUTER_API_KEY=... npm run eval:deepen      (DEEPEN_EVAL_ADULT=1 uses the adult list's model)
import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { writeVisualizationScript } = await import("@/lib/server/writer");
const SCRIPT = "You unlock your own front door. The keys are warm in your hand. Morning light fills the kitchen. You hear the sea through the open window. You are at home here. It is done.";

it.each([3, 5] as const)("%s-minute Deepen: every run gives a script in time", async (durationMinutes) => {
  const rows = [];
  for (let variant = 0; variant < 5; variant++) {
    const started = Date.now();
    const r = await writeVisualizationScript({
      key: process.env.OPENROUTER_API_KEY ?? "sk-or-proxy-injected", want: "a small house by the sea", script: SCRIPT, focus: "I am home", name: "Al",
      durationMinutes, variant, isAdult: process.env.DEEPEN_EVAL_ADULT === "1",
    });
    const seconds = (Date.now() - started) / 1000;
    rows.push(r.ok
      ? { seconds, outcome: "ok", model: r.script.model, words: r.script.lines.join(" ").split(/\s+/).length }
      : { seconds, outcome: r.reason, model: r.model, tries: r.tries?.map((t) => `${t.outcome} ${t.words ?? ""}`).join(", ") });
  }
  console.table(rows); // the number of calls is in each [viz_script_try] line above
  expect(rows.filter((r) => r.outcome !== "ok")).toEqual([]);
});
