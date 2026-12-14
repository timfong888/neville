// Wires a subscriber that calls recordListen whenever a new item starts playing,
// or when the local calendar day changes (Play All loop of a single recording).
// Using itemId changes *and* day changes catches both midnight-crossing cases.
//
// recordListen calls are serialized: when a write is in-flight, new calls are
// queued and drained one-by-one, preventing overlapping KV reads/writes from
// overwriting each other across midnight. Framework-free — deps are injected
// for testability (#740).

function toLocalDay(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function wireStreakSub(opts: {
  subscribe: (fn: () => void) => () => void;
  state: () => { status: string; itemId: string };
  recordListen: (now?: number) => Promise<void>;
  now?: () => number;
}): () => void {
  const getNow = opts.now ?? (() => Date.now());
  let lastItemId = "";
  let lastRecordedDay = "";

  // Serialization queue: at most one pending ts at a time (last-write-wins for
  // overlap within the same day; different days must all be flushed in order).
  let running = false;
  const queue: number[] = [];

  function drainNext(): void {
    if (queue.length === 0) { running = false; return; }
    const ts = queue.shift()!;
    opts.recordListen(ts)
      .catch((e) => console.error("[streak_record_failed]", e))
      .then(drainNext, drainNext);
  }

  function scheduleWrite(ts: number): void {
    if (!running) {
      running = true;
      opts.recordListen(ts)
        .catch((e) => console.error("[streak_record_failed]", e))
        .then(drainNext, drainNext);
    } else {
      queue.push(ts);
    }
  }

  return opts.subscribe(() => {
    const { status, itemId } = opts.state();
    if (status === "playing" && itemId) {
      const ts = getNow();
      const day = toLocalDay(ts);
      if (itemId !== lastItemId || day !== lastRecordedDay) {
        lastItemId = itemId;
        lastRecordedDay = day;
        scheduleWrite(ts);
      }
    } else if (status !== "playing") {
      lastItemId = "";
    }
  });
}
