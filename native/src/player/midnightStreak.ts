// Wires a subscriber that calls recordListen whenever a new item starts playing.
// Using itemId changes (not status transitions) catches the midnight-crossing case:
// when Play All advances to the next track after midnight the new itemId triggers
// recordListen for the new local day while recordListen's idempotency means same-day
// advances are no-ops. Framework-free — deps are injected for testability (#740).
//
// recordListen calls are serialized through `pending` so that a pre-midnight KV
// write in flight when the next track starts cannot overwrite the post-midnight
// increment (read-modify-write race across the midnight boundary).
export function wireStreakSub(opts: {
  subscribe: (fn: () => void) => () => void;
  state: () => { status: string; itemId: string };
  recordListen: (now?: number) => Promise<void>;
  now?: () => number;
}): () => void {
  const getNow = opts.now ?? (() => Date.now());
  let lastItemId = "";
  let pending: Promise<void> = Promise.resolve();
  return opts.subscribe(() => {
    const { status, itemId } = opts.state();
    if (status === "playing" && itemId && itemId !== lastItemId) {
      lastItemId = itemId;
      const ts = getNow(); // capture timestamp at observation time, not at write time
      pending = pending.then(() =>
        opts.recordListen(ts).catch((e) => console.error("[streak_record_failed]", e))
      );
    } else if (status !== "playing") {
      lastItemId = "";
    }
  });
}
