// Issue #589: bar title and Library row highlight must name the same item at all times.
// Root cause: lastQueueItems (now deleted) was overwritten by prefetch/reorder builds,
// causing idAtClipIndex to return items from a different queue than the playing one.
// Fix: np.itemId is set by the playing session's own at() and never touched by prefetches.
import { describe, expect, it, vi } from "vitest";
import type { Manifestation } from "@/lib/library/model";
import { makeNowPlaying } from "@/native/src/player/nowPlaying";
import { makePlayAll } from "@/native/src/player/playAll";
import type { PlayState } from "@/native/src/seams/types";
import { playingItemId } from "@/lib/playingItemId";

const h = vi.hoisted(() => ({
  manifestations: [] as unknown[],
  uris: {} as Record<string, string | null>,
  kept: [] as string[],
}));
vi.mock("@/native/src/seams/library", () => ({
  library: {
    load: async () => ({ manifestations: h.manifestations }),
    audioUri: async (id: string) => h.uris[id] ?? null,
  },
}));
vi.mock("@/native/src/seams/audio", () => ({
  audio: { keep: async (name: string, src: string) => (h.kept.push(name), `kept:${src}`) },
}));
import { libraryRecordings } from "@/native/src/player/copies";

function makeItem(id: string, title: string, createdAt: number): Manifestation {
  return { id, title, hasAudio: true, createdAt, updatedAt: createdAt, lines: [], voiceName: "", voiceId: "", want: "", firstName: "" };
}

function fakeAudio() {
  const opens: Array<{ srcs: string[]; o: { title: string; loop?: boolean; onState(s: PlayState): void }; play: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }> = [];
  let count = 0;
  return {
    audio: {
      configure: async () => undefined,
      opened: () => count,
      release() {},
      open: (srcs: string[], o: typeof opens[0]["o"]) => {
        count++;
        const s = { srcs, o, play: vi.fn(), stop: vi.fn() };
        opens.push(s);
        return s;
      },
    },
    opens,
  };
}

function setup(items: { id: string; title: string }[]) {
  h.kept.length = 0;
  const base = Date.now();
  h.manifestations = items.map((i, j) => makeItem(i.id, i.title, base - j));
  h.uris = Object.fromEntries(items.map((i) => [i.id, `uri-${i.id}`]));
  const { audio, opens } = fakeAudio();
  const np = makeNowPlaying(audio);
  const pa = makePlayAll({
    save: async (name) => `file:${name}`,
    load: (gone) => libraryRecordings(gone),
    bell: async () => false,
  });
  return { np, pa, opens };
}

describe("np.itemId is the single source of truth for the playing item (#589)", () => {
  it("regression: prefetch after play does not corrupt itemId (fails without the fix)", async () => {
    // Three items. Play all starts with the queue in this order: a, b, c.
    const { np, pa, opens } = setup([
      { id: "a", title: "Affirmation A" },
      { id: "b", title: "Affirmation B" },
      { id: "c", title: "Affirmation C" },
    ]);

    await np.play(pa.job);
    // Advance to item b (clip index 2).
    opens[0].o.onState({ playing: true, index: 2, ended: false });
    expect(np.state().itemId).toBe("b");
    expect(np.state().title).toBe("Affirmation B");

    // Simulate a prefetch triggered by a reorder. buildFrom(null) starts at item[0]
    // in a fresh load — this is what used to overwrite lastQueueItems and corrupt the highlight.
    pa.reset();
    await pa.prepare(); // triggers a new buildFrom(null) → old code: lastQueueItems = new queue

    // The playing session's state must still reflect item b, not item a.
    expect(np.state().itemId).toBe("b");
    expect(np.state().title).toBe("Affirmation B");

    // playingItemId must agree with np.title.
    const playingId = playingItemId(np.state());
    expect(playingId).toBe("b");
  });

  it("interleaving: reset + multiple prepares do not change itemId mid-play", async () => {
    const { np, pa, opens } = setup([
      { id: "x", title: "X" },
      { id: "y", title: "Y" },
      { id: "z", title: "Z" },
    ]);

    await np.play(pa.job);
    // Advance to item y (clip index 2).
    opens[0].o.onState({ playing: true, index: 2, ended: false });
    expect(np.state().itemId).toBe("y");

    // Multiple concurrent resets and prepares (bell change, reorder, library change, watchdog).
    pa.reset(); await pa.prepare();
    pa.reset(); await pa.prepare();
    pa.reset(); await pa.prepare();

    // Still on y.
    expect(np.state().itemId).toBe("y");
    expect(np.state().title).toBe("Y");
    expect(playingItemId(np.state())).toBe("y");
  });

  it("atIndex() reads from the playing queue, not the prefetch queue", async () => {
    const { np, pa, opens } = setup([
      { id: "p", title: "P" },
      { id: "q", title: "Q" },
      { id: "r", title: "R" },
    ]);

    await np.play(pa.job);
    opens[0].o.onState({ playing: true, index: 2, ended: false }); // at q (index 2)

    // Trigger a prefetch that starts from r (not from p like the original build).
    pa.reset();
    await pa.prepare(); // new build from p (default start from first item)

    // atIndex should still read from the PLAYING session's prepared.
    // The playing session started at p (index 0 = p, 2 = q, 4 = r).
    expect(np.atIndex(0)?.itemId).toBe("p");
    expect(np.atIndex(2)?.itemId).toBe("q");
    expect(np.atIndex(4)?.itemId).toBe("r");
  });

  it("atIndex() wraps to first item when past end of looping queue (P2 fix)", async () => {
    // Three items → 6 clips (item+gap each). On the last item, clip index = 4.
    // np.index + 2 = 6, which equals clips.length. atIndex should wrap to 0 → item A.
    const { np, pa, opens } = setup([
      { id: "a", title: "A" },
      { id: "b", title: "B" },
      { id: "c", title: "C" },
    ]);
    await np.play(pa.job);
    opens[0].o.onState({ playing: true, index: 4, ended: false }); // at c (last)
    expect(np.state().itemId).toBe("c");
    // atIndex(6) is past the end of a 6-clip loop — must wrap to index 0, not clamp to c.
    const nextItem = np.atIndex(6);
    expect(nextItem?.itemId).toBe("a");
    expect(nextItem?.itemId).not.toBe("c");
  });

  it("atIndex() returns null when past end of non-looping session (P2 fix)", async () => {
    // Single-recording play (loops=1): at() always returns the same item regardless of i,
    // but clips.length = 1 (no gap for a single non-looping clip). atIndex(2) should be null.
    const { audio } = fakeAudio();
    const np = makeNowPlaying(audio);
    // Build a minimal non-looping job.
    let resolvePlay!: (s: { playing?: boolean; ended?: boolean; failed?: boolean; index?: number; progress?: number }) => void;
    const job = {
      id: "solo",
      title: "Solo",
      route: "/library/solo",
      empty: "",
      prepare: async () => ({
        clips: ["clip-solo"],
        loop: false,
        at: (_i: number) => ({ title: "Solo", position: 1, total: 1, itemId: "solo" }),
      }),
    };
    await np.play(job);
    expect(np.atIndex(0)?.itemId).toBe("solo");
    // Past end of non-looping session → null, not "solo".
    expect(np.atIndex(2)).toBeNull();
  });

  it("library-change rebuild continues from np.itemId (not from a stale queue snapshot)", async () => {
    const { np, pa, opens } = setup([
      { id: "a", title: "A" },
      { id: "b", title: "B" },
      { id: "c", title: "C" },
    ]);

    await np.play(pa.job);
    opens[0].o.onState({ playing: true, index: 2, ended: false }); // at b
    expect(np.state().itemId).toBe("b");

    // Simulate prefetch overwriting the queue (this is what used to corrupt idAtClipIndex).
    pa.reset();
    await pa.prepare();

    // Library-change rebuild uses np.state().itemId — always b, never the stale queue item.
    const { itemId } = np.state();
    pa.reset();
    const p = await pa.jobFrom(itemId || null).prepare();
    // jobFrom("b") starts from item after b → first clip should be c.
    expect(p?.clips[0]).toContain("c");
  });
});
