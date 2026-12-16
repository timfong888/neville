// Server-only Silk Compute client (#717).
// The key never leaves the server: nothing in this file returns or logs it.
// Route is guarded by silkEnabled() + silkApiKey() checks in the caller.
import "server-only";
import limits from "@/config/limits.json";

export const SILK_MODEL = "deepseek-v4.1-flash-1017-uncensored";

// SILK_BASE_URL env override exists so tests can point the client at a local stand-in.
// Evaluated lazily (at call time) so tests can set the env var after module load.
function silkBase(): string {
  return process.env.SILK_BASE_URL?.trim() || "https://api.silkcompute.com";
}

const SILK_USD_PER_M_IN = 0.24;
const SILK_USD_PER_M_OUT = 0.90;

/** True when the config flag is on. Default false — the route ships dark. */
export function silkEnabled(): boolean {
  return (limits as unknown as { silkEnabled?: boolean }).silkEnabled === true;
}

/** The Silk API key from env; undefined if unset or blank. Never logged. */
export function silkApiKey(): string | undefined {
  const k = process.env.SILK_API_KEY?.trim();
  return k ? k : undefined;
}

/** Estimated cost from Silk token counts at published pricing. */
export function silkCost(promptTokens: number, completionTokens: number): number {
  return (promptTokens * SILK_USD_PER_M_IN + completionTokens * SILK_USD_PER_M_OUT) / 1_000_000;
}

export type SilkCallResult =
  | { ok: true; text: string; costUsd: number }
  | { ok: false; reason: "no_key" | "http_status" | "timeout" | "empty" | "exception"; status?: number };

/** POST a chat completion to Silk. The key is read fresh each call and never logged. */
export async function callSilk(opts: {
  messages: Array<{ role: string; content: string }>;
  maxTokens: number;
  timeoutMs: number;
}): Promise<SilkCallResult> {
  const key = silkApiKey();
  if (!key) return { ok: false, reason: "no_key" };

  let res: Response;
  try {
    res = await fetch(`${silkBase()}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: SILK_MODEL,
        max_tokens: opts.maxTokens,
        reasoning_effort: "low",
        messages: opts.messages,
      }),
      signal: AbortSignal.timeout(opts.timeoutMs),
    });
  } catch (e) {
    const name = e instanceof Error ? e.name : "unknown";
    return { ok: false, reason: name === "TimeoutError" || name === "AbortError" ? "timeout" : "exception" };
  }

  if (!res.ok) return { ok: false, reason: "http_status", status: res.status };

  let json: { choices?: Array<{ message?: { content?: unknown } }>; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  try {
    json = await res.json();
  } catch (e) {
    const name = e instanceof Error ? e.name : "unknown";
    return { ok: false, reason: name === "TimeoutError" || name === "AbortError" ? "timeout" : "exception" };
  }

  const text = json.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) return { ok: false, reason: "empty" };

  const promptTokens = json.usage?.prompt_tokens ?? 0;
  const completionTokens = json.usage?.completion_tokens ?? 0;
  const costUsd = silkCost(promptTokens, completionTokens);

  return { ok: true, text, costUsd };
}
