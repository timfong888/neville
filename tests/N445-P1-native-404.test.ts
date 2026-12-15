import { describe, expect, it, vi } from "vitest";
import { queueAndReplayEditCount } from "@/lib/library/editCountSync";

function makeKv() {
  const store = new Map<string, string>();
  return {
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    set: vi.fn(async (key: string, value: string) => { store.set(key, value); return true; }),
    remove: vi.fn(async (key: string) => { store.delete(key); }),
    _store: store,
  };
}

describe("N445 native pending edit replay", () => {
  it("keeps a failed edit (including non-404) and replays only unacknowledged events", async () => {
    const kv = makeKv();
    const id = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const offline = vi.fn().mockRejectedValue(new Error("server unavailable"));

    await queueAndReplayEditCount(id, 3, kv, offline);
    expect(kv._store.get(`pendingEditCount:${id}`)).toBe("3");

    const delivered = vi.fn().mockResolvedValue(1);
    await queueAndReplayEditCount(id, 3, kv, delivered);
    expect(delivered.mock.calls.map(([, eventId]) => eventId)).toEqual([
      `edit:${id}:1`, `edit:${id}:2`, `edit:${id}:3`,
    ]);
    expect(kv._store.has(`pendingEditCount:${id}`)).toBe(false);

    delivered.mockClear();
    await queueAndReplayEditCount(id, 4, kv, delivered);
    // A subsequent save sends its new event only; acknowledged history is not replayed.
    expect(delivered.mock.calls.map(([, eventId]) => eventId)).toEqual([`edit:${id}:4`]);
  });
});
