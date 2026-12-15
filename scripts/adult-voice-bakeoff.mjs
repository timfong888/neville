#!/usr/bin/env node
// Produces a small, non-explicit voice comparison using the existing OpenRouter key.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "public/voice-samples/adult-bakeoff");
const key = process.env.OPENROUTER_API_KEY?.trim();
if (!key) throw new Error("OPENROUTER_API_KEY is required");

const cases = [
  ["romantic-evening", "The evening is quiet, and I feel grateful for a kind, steady connection."],
  ["romantic-trust", "I welcome trust, patience, and the comfort of being understood."],
  ["gentle-presence", "I slow down, breathe easily, and let this peaceful moment be enough."],
  ["warmth", "There is warmth in a shared smile and confidence in a thoughtful pause."],
  ["affection", "I choose tenderness, respect, and an open heart in every conversation."],
];
const models = [
  ["orpheus-tara", "canopylabs/orpheus-3b-0.1-ft", "tara"],
  ["kokoro-heart", "hexgrad/kokoro-82m", "af_heart"],
];

mkdirSync(OUT, { recursive: true });
const results = [];
for (const [id, model, voice] of models) {
  for (const [name, input] of cases) {
    const response = await fetch("https://openrouter.ai/api/v1/audio/speech", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "X-Title": "Neville adult voice bake-off" },
      body: JSON.stringify({ model, voice, input, response_format: "mp3" }),
    });
    if (!response.ok) throw new Error(`${model}/${name}: ${response.status} ${await response.text()}`);
    const generationId = response.headers.get("x-generation-id");
    if (!generationId) throw new Error(`${model}/${name}: no generation id`);
    let costUsd = null;
    // Usage is finalized asynchronously after the audio response completes.
    for (let attempt = 0; attempt < 5 && costUsd === null; attempt++) {
      const generation = await fetch(`https://openrouter.ai/api/v1/generation?id=${generationId}`, {
        headers: { Authorization: `Bearer ${key}` },
      }).then((r) => r.json());
      costUsd = generation.data?.total_cost ?? null;
      if (costUsd === null) await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
    const file = `${id}-${name}.mp3`;
    writeFileSync(join(OUT, file), Buffer.from(await response.arrayBuffer()));
    results.push({ id, model, voice, name, file, chars: input.length, generationId, costUsd });
  }
}
writeFileSync(join(OUT, "report.json"), `${JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2)}\n`);
