// "Play all on loop" (#157) as a job for the app-level controller: every recording in the Library's order,
// a pause after each (with a soft bell when on), the engine's loop returning to the first after the last.
import { gapClip, roundAt } from "@/lib/playerQueue";
import { fixedTimeStop } from "@/lib/session/fixedTimeStop";
import type { AudioSeam } from "../seams/types";
import { LOOP_GAP_MS, type LoopItem, loopQueue, playlistGapName } from "./loop";
import type { PlayJob, Prepared } from "./nowPlaying";

export function makePlayAll(d: { save: AudioSeam["save"]; load(gone: () => boolean): Promise<LoopItem<string>[]>; /** Whether the gap carries the bell. Read at each build. */ bell(): Promise<boolean>; /** Measure the duration of a clip in seconds. When provided, the prepared result includes `durationSec`. */ duration?: (src: string) => Promise<number>; /** Pass through to every prepared result so library-rebuild and watchdog jobs re-attach the music bed. */ music?: boolean }) {
  let ready: Promise<Prepared | null> | null = null;
  // Bumped by `reset`, so a build the Library has outdated stops copying and cannot replace the new build's names.
  let gen = 0;
  const listeners = new Set<() => void>();
  // Per-itemId cache: populated eagerly (by the detail screen on mount) so the browser
  // user-activation token is not consumed by the async d.load in jobStartingAt.prepare().
  const readyFrom = new Map<string, Promise<Prepared | null>>();
  // Track items whose prepareFrom resolved to non-null so we only evict resolved (not in-flight)
  // entries when a new build overwrites the shared blob names.
  const resolvedFrom = new Set<string>();
  const prepareFrom = (itemId: string): Promise<Prepared | null> => {
    const existing = readyFrom.get(itemId);
    if (existing) return existing;
    const ref = { p: null as Promise<Prepared | null> | null };
    const p = (async () => {
      const mine = gen;
      const items = await d.load(() => mine !== gen);
      // Guard after the async load: reset() may have bumped gen while we were waiting (gone()
      // returns true mid-copy but already-copied items are still included in the result).
      if (mine !== gen) { if (readyFrom.get(itemId) === ref.p) readyFrom.delete(itemId); return null; }
      if (!items.length) { if (readyFrom.get(itemId) === ref.p) readyFrom.delete(itemId); return null; }
      const idx = items.findIndex((i) => i.id === itemId);
      const prevId = idx > 0 ? items[idx - 1].id : null;
      const result = await buildFrom(prevId, items);
      // buildFrom's d.save writes to shared blob names (e.g. player-loop-N), so any other
      // per-item entry's URLs are now stale. Evict only already-resolved entries (not in-flight
      // ones — evicting a pending entry would force a fresh d.load on the next tap for that item,
      // losing the user-activation token on web). Also null out ready: the Home cache is stale.
      // Notify subscribers so sibling detail screens can re-arm fromHereReady.
      if (result !== null && mine === gen) {
        resolvedFrom.add(itemId);
        for (const k of resolvedFrom) { if (k !== itemId) { readyFrom.delete(k); resolvedFrom.delete(k); } }
        ready = null;
        listeners.forEach((fn) => fn());
      }
      return result;
    })();
    ref.p = p;
    readyFrom.set(itemId, p);
    p.catch(() => { if (readyFrom.get(itemId) === ref.p) readyFrom.delete(itemId); });
    return p;
  };
  // `startId`: the item whose successor begins the new queue (null = start from items[0]).
  //   - null → standard build from the first item.
  //   - non-null and found → start from the item after startId (wrapping).
  //   - non-null but deleted → start from items[0].
  const buildFrom = async (startId: string | null, preloadedItems?: LoopItem<string>[]): Promise<Prepared | null> => {
    const mine = gen;
    const items = preloadedItems ?? await d.load(() => mine !== gen);
    // staleness guard: only meaningful for the async d.load path above (preloadedItems have no await
    // before this check; the caller's mine !== gen guard in prepareFrom covers that path).
    if (mine !== gen) return null;
    if (!items.length) return null;
    const bell = await d.bell();
    const gapFile = await d.save(playlistGapName(bell), gapClip(bell, LOOP_GAP_MS), "audio/wav");
    const prevIdx = startId ? items.findIndex((i) => i.id === startId) : -1;
    const effectiveStart = prevIdx >= 0 ? items[(prevIdx + 1) % items.length].id : items[0].id;
    const q = loopQueue("all", items, effectiveStart, gapFile);
    const at = (i: number) => {
      const n = Math.min(q.items.length, roundAt(i).round);
      return { title: q.items[n - 1].title || "Untitled", position: n, total: q.items.length, itemId: q.items[n - 1].id };
    };
    let durationSec: number | undefined;
    let itemDurations: number[] | undefined;
    if (d.duration && items.length > 0) {
      const durs = await Promise.all(items.map((it) => d.duration!(it.src).catch(() => 0)));
      const gapSec = LOOP_GAP_MS / 1000;
      // Each item is followed by a gap (including the last, before looping back).
      durationSec = durs.reduce((s, v) => s + v, 0) + items.length * gapSec;
      // Only publish durations when every measurement is valid; a zero from a failed read
      // (AudioSeam.duration returns 0 rather than rejecting) must not reach fixedTimeStop.
      if (durs.every((v) => v > 0 && isFinite(v))) {
        // Rotate durations to match the clip order (which starts from effectiveStart).
        const startIdx = prevIdx >= 0 ? (prevIdx + 1) % items.length : 0;
        itemDurations = startIdx > 0 ? [...durs.slice(startIdx), ...durs.slice(0, startIdx)] : durs;
      }
    }
    return { clips: q.clips, loop: true, at, durationSec, itemDurations, music: d.music };
  };
  // Starts at `itemId`, placed by the order this build reads, not the one the screen showed. Null when
  // the recording has left the library, rather than starting from the top.
  const buildAt = async (itemId: string): Promise<Prepared | null> => {
    const mine = gen;
    // Null ready immediately: a concurrent first-row tap must not reuse a cache whose shared
    // blob names this build may overwrite once d.load / buildFrom starts copying.
    const savedReady = ready;
    ready = null;
    const items = await d.load(() => mine !== gen);
    const idx = items.findIndex((i) => i.id === itemId);
    const p = mine === gen && idx >= 0 ? await buildFrom(idx > 0 ? items[idx - 1].id : null, items) : null;
    // Evict per-item caches and notify only when a build ran (blob names were replaced).
    // idx < 0 means the item left the library; no blob URLs were replaced, so readyFrom stays valid.
    if (p !== null) {
      readyFrom.clear();
      resolvedFrom.clear();
      listeners.forEach((fn) => fn());
    } else if (mine === gen && idx < 0) {
      // No blob names were overwritten; restore the prior cache so the next play does not wait.
      ready = ready ?? savedReady;
    }
    return p;
  };
  // Made ahead, so Play does not wait (a browser needs Play inside the tap). A failed build is forgotten.
  // On success, evict all per-item entries: they reference the same shared blob names and are now stale.
  // Fire listeners so detail screens know their per-item cache is gone and must re-arm fromHereReady.
  const prepare = () => {
    if (!ready) {
      const p = buildFrom(null);
      ready = p;
      p.then((r) => { if (r !== null && ready === p) { readyFrom.clear(); listeners.forEach((fn) => fn()); } })
        .catch(() => void (ready === p && (ready = null)));
    }
    return ready!;
  };
  // What a start waits for is never an outdated build.
  const current = async (): Promise<Prepared | null> => {
    for (;;) {
      const mine = gen;
      const p = await prepare();
      if (mine === gen) return p;
    }
  };
  const job: PlayJob = { id: "all", title: "Neville", route: "/library", empty: "Nothing to play yet. Save a recording first.", prepare: current };
  return {
    job,
    prepare: current,
    /** A one-shot job that starts from the item after `prevPlayingId` in the new library.
     *  If `prevPlayingId` was deleted, starts from the first item. Shows the library-change
     *  note when nothing remains. */
    jobFrom(prevPlayingId: string | null): PlayJob {
      return {
        ...job,
        empty: "Playback stopped because your library changed.",
        prepare: async () => {
          // Null ready before buildFrom starts copying shared blob names (mirrors buildAt /
          // jobFixed). A concurrent first-row prepare() that runs between here and when
          // buildFrom finishes must not reuse a cache whose URLs are being replaced.
          ready = null;
          readyFrom.clear();
          resolvedFrom.clear();
          const result = await buildFrom(prevPlayingId);
          return result;
        },
      };
    },
    /**
     * A one-shot fixed-time job (issue 398). Plays recordings until adding the next
     * would reach or exceed `limitSec`. Always plays at least one recording.
     *
     * Stop rule (Tim, 2026-12-01): cumulative time INCLUDING the recording must be
     * strictly less than the limit. Equal means "do not start".
     *
     * Falls back to the continuous loop job when item durations are unavailable.
     */
    jobFixed(limitSec: number, startId?: string | null, atId?: string): PlayJob {
      return {
        ...job,
        prepare: async () => {
          // Null ready before buildFrom/buildAt starts copying shared blob names, so a concurrent
          // first-row prepare() cannot reuse a cache that is about to be overwritten (mirrors jobFrom).
          if (startId != null || atId != null) { ready = null; readyFrom.clear(); resolvedFrom.clear(); }
          const p = atId != null ? await buildAt(atId) : startId != null ? await buildFrom(startId) : await current();
          if (!p) return null;
          if (!p.itemDurations || p.itemDurations.length === 0) {
            // No durations available (device error, file not measured): fall back to loop.
            return p;
          }
          const gapSec = LOOP_GAP_MS / 1000;
          const { count, warn } = fixedTimeStop(p.itemDurations, gapSec, limitSec);
          const M = p.itemDurations.length; // recordings per pass
          // Build clips for `count` recordings. Each pass is p.clips = [r0,gap,r1,gap,...,rM-1,gap].
          // Extending and slicing to 2*count-1 gives: [r0,gap,r1,gap,...,r_{count-1}] — no trailing gap.
          const passCount = Math.ceil(count / M) + 1;
          const extended = Array.from({ length: passCount }, () => p.clips).flat();
          const clips = extended.slice(0, 2 * count - 1);
          const at = (i: number) => {
            const k = Math.floor(i / 2); // 0-indexed recording
            const item = p.at(k % M * 2); // map to pass-local at() result for title + itemId
            return { title: item.title, position: k + 1, total: count, itemId: item.itemId };
          };
          return { clips, loop: false, at, warn, music: d.music };
        },
      };
    },
    /** A one-shot job that starts at `itemId` in the saved order. */
    jobAt(itemId: string): PlayJob {
      return { ...job, empty: "Playback stopped because your library changed.", prepare: () => buildAt(itemId) };
    },
    jobStartingAt(itemId: string): PlayJob {
      return { ...job, id: `all:${itemId}`, prepare: () => prepareFrom(itemId) };
    },
    /** The Library changed: copy again at the next start, and tell whoever made the copies ahead. */
    reset() {
      gen++;
      ready = null;
      readyFrom.clear();
      resolvedFrom.clear();
      listeners.forEach((fn) => fn());
    },
    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
}
