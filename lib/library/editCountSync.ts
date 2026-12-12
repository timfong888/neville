type KV = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<boolean>;
  remove(key: string): Promise<void>;
};

const keyFor = (id: string) => `pendingEditCount:${id}`;
const acknowledgedKeyFor = (id: string) => `acknowledgedEditCount:${id}`;

/** Queues an edit before sending it, so every retry remains idempotent. */
export async function queueAndReplayEditCount(
  id: string,
  editCount: number,
  kv: KV,
  notify: (id: string, eventId: string) => Promise<number>,
): Promise<void> {
  const pending = Number(await kv.get(keyFor(id)) ?? 0);
  await kv.set(keyFor(id), String(Math.max(pending, editCount)));
  await replayPendingEditCount(id, kv, notify);
}

/** Replays only work that was queued by an earlier failed attempt. */
export async function replayPendingEditCount(
  id: string,
  kv: KV,
  notify: (id: string, eventId: string) => Promise<number>,
): Promise<void> {
  const target = Number(await kv.get(keyFor(id)) ?? 0);
  if (!Number.isInteger(target) || target < 1) return;
  const acknowledged = Number(await kv.get(acknowledgedKeyFor(id)) ?? 0);
  if (!Number.isInteger(acknowledged) || acknowledged < 0) return;
  if (acknowledged >= target) {
    await kv.remove(keyFor(id));
    return;
  }
  try {
    for (let n = acknowledged + 1; n <= target; n += 1) {
      await notify(id, `edit:${id}:${n}`);
      // Advance after each acknowledgement so a partial replay resumes at the
      // first unsent event rather than resending the entire history.
      await kv.set(acknowledgedKeyFor(id), String(n));
    }
    await kv.remove(keyFor(id));
  } catch {
    // The queued high-water mark remains for the next edit/app session.
  }
}
