import "server-only";
import { waitUntil } from "@vercel/functions";
import { redisEnv } from "@/lib/server/redis";

export type FailureEntry = { count: number; sampleIds: string[] };
export type DaySummary = Record<string, FailureEntry>;

const MAX_IDS = 5;
const TTL_SEC = 8 * 24 * 3600;

const mem = new Map<string, FailureEntry>();
// Idempotency: each requestId is counted exactly once per reason per day.
const seen = new Set<string>();

export function todayUTC(): string {
  return new Date().toISOString().slice(0, 10);
}

export function recordFailure(reason: string, requestId?: string): number {
  const k = `${todayUTC()}:${reason}`;
  if (requestId) {
    const dedup = `${k}:${requestId}`;
    if (seen.has(dedup)) return mem.get(k)?.count ?? 0;
    seen.add(dedup);
  }
  const e = mem.get(k) ?? { count: 0, sampleIds: [] };
  e.count++;
  if (requestId && e.sampleIds.length < MAX_IDS) e.sampleIds.push(requestId);
  mem.set(k, e);
  const work = redisRecord(todayUTC(), reason, requestId).catch(() => {});
  try {
    waitUntil(work);
  } catch {}
  return e.count;
}

// Like recordFailure but awaits the Redis INCR and returns the durable global count.
// Use this when the threshold decision must reflect the count across all instances.
export async function recordFailureDurable(reason: string, requestId?: string): Promise<number> {
  const k = `${todayUTC()}:${reason}`;
  if (requestId) {
    const dedup = `${k}:${requestId}`;
    if (seen.has(dedup)) return mem.get(k)?.count ?? 0;
    seen.add(dedup);
  }
  const e = mem.get(k) ?? { count: 0, sampleIds: [] };
  e.count++;
  if (requestId && e.sampleIds.length < MAX_IDS) e.sampleIds.push(requestId);
  mem.set(k, e);
  const redisCount = await redisRecord(todayUTC(), reason, requestId).catch(() => null);
  return redisCount ?? e.count;
}

// Lua script: atomically SADD the attempt id and INCR the counter in one round
// trip. If SADD returns 0 (already seen), returns the current count without
// incrementing — the dedup marker and the count are always updated together,
// so a failed second HTTP call cannot leave an attempt marked seen but uncounted.
// KEYS[1]=seen set, KEYS[2]=count key, KEYS[3]=reasons set, KEYS[4]=ids list
// ARGV[1]=id, ARGV[2]=ttl, ARGV[3]=reason, ARGV[4]=max_ids
const FAIL_DEDUP = `-- neville:fail-dedup
local added = redis.call('SADD', KEYS[1], ARGV[1])
redis.call('EXPIRE', KEYS[1], tonumber(ARGV[2]), 'NX')
if added == 0 then
  return tonumber(redis.call('GET', KEYS[2]) or '0')
end
redis.call('SADD', KEYS[3], ARGV[3])
redis.call('EXPIRE', KEYS[3], tonumber(ARGV[2]), 'NX')
local n = redis.call('INCR', KEYS[2])
redis.call('EXPIRE', KEYS[2], tonumber(ARGV[2]), 'NX')
redis.call('RPUSH', KEYS[4], ARGV[1])
redis.call('LTRIM', KEYS[4], 0 - tonumber(ARGV[4]), -1)
redis.call('EXPIRE', KEYS[4], tonumber(ARGV[2]), 'NX')
return n`;

// Returns the new durable count, or null when Redis is not configured.
async function redisRecord(day: string, reason: string, id?: string): Promise<number | null> {
  const env = redisEnv();
  if (!env) return null; // no Redis — caller falls back to in-process count
  const base = `neville:fail:${day}:${reason}`;

  if (id) {
    // Single EVAL: SADD and INCR in one atomic round trip via the pipeline endpoint.
    const res = await fetch(`${env.url}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.token}`, "Content-Type": "application/json" },
      body: JSON.stringify([
        [
          "EVAL", FAIL_DEDUP,
          4,                                     // numkeys
          `${base}:seen`,
          `${base}:n`,
          `neville:fail:${day}:reasons`,
          `${base}:ids`,
          id,                                    // ARGV[1]
          TTL_SEC,                               // ARGV[2]
          reason,                                // ARGV[3]
          MAX_IDS,                               // ARGV[4]
        ],
      ]),
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) throw new Error(`redis ${res.status}`);
    const [reply] = (await res.json()) as Array<{ result: unknown }>;
    return Number(reply?.result ?? 0);
  }

  // No attempt ID — just increment and record sample.
  const cmds: (string | number)[][] = [
    ["INCR", `${base}:n`],
    ["EXPIRE", `${base}:n`, TTL_SEC, "NX"],
    ["SADD", `neville:fail:${day}:reasons`, reason],
    ["EXPIRE", `neville:fail:${day}:reasons`, TTL_SEC, "NX"],
  ];
  const res = await fetch(`${env.url}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmds),
    signal: AbortSignal.timeout(2000),
  });
  if (!res.ok) throw new Error(`redis ${res.status}`);
  const replies = (await res.json()) as Array<{ result: unknown }>;
  return Number(replies[0]?.result ?? 0);
}

export async function failureSummaryRedis(day: string): Promise<DaySummary | null> {
  const env = redisEnv();
  if (!env) return null;
  const r1 = await fetch(`${env.url}/smembers/neville:fail:${encodeURIComponent(day)}:reasons`, {
    headers: { Authorization: `Bearer ${env.token}` },
    signal: AbortSignal.timeout(2000),
  });
  if (!r1.ok) return null;
  const { result: reasons } = (await r1.json()) as { result?: string[] };
  if (!reasons?.length) return {};
  const cmds = reasons.flatMap((r) => [
    ["GET", `neville:fail:${day}:${r}:n`],
    ["LRANGE", `neville:fail:${day}:${r}:ids`, "0", "-1"],
  ]);
  const r2 = await fetch(`${env.url}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmds),
    signal: AbortSignal.timeout(2000),
  });
  if (!r2.ok) return null;
  const replies = (await r2.json()) as Array<{ result: unknown }>;
  const out: DaySummary = {};
  reasons.forEach((r, i) => {
    out[r] = {
      count: Number(replies[i * 2]?.result ?? 0),
      sampleIds: (replies[i * 2 + 1]?.result as string[] | null) ?? [],
    };
  });
  return out;
}

export function failureSummaryMemory(): Record<string, DaySummary> {
  const out: Record<string, DaySummary> = {};
  for (const [k, v] of mem) {
    const sep = k.indexOf(":");
    const day = k.slice(0, sep);
    const reason = k.slice(sep + 1);
    if (!out[day]) out[day] = {};
    out[day][reason] = { count: v.count, sampleIds: [...v.sampleIds] };
  }
  return out;
}

/** For tests. */
export function resetFailureStore(): void {
  mem.clear();
  seen.clear();
}
