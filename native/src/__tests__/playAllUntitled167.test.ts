// Regression test for #167: an untitled recording must show "Untitled" in the now-playing bar,
// not an empty string. The bug: playAll.at() returned item.title with no fallback.
import { makePlayAll } from "../player/playAll";
import type { LoopItem } from "../player/loop";

jest.mock("@/lib/playerQueue", () => ({
  gapClip: () => new Uint8Array(),
  roundAt: (i: number) => ({ round: Math.floor(Math.max(0, i) / 2) + 1, inGap: i % 2 === 1 }),
}));

const item = (id: string, title: string): LoopItem<string> => ({ id, src: `file://${id}`, title });

describe("playAll.at() title fallback (#167)", () => {
  it("returns 'Untitled' when a recording's title is empty", async () => {
    const pa = makePlayAll({
      save: async (_n, _b, _m) => "gap.wav",
      load: async () => [item("r1", ""), item("r2", "Good Title")],
      bell: async () => false,
    });
    const p = await pa.prepare();
    expect(p).not.toBeNull();
    // at(0) = clip index 0 → first recording (r1, empty title)
    const first = p!.at(0);
    expect(first.title).toBe("Untitled");
    expect(first.itemId).toBe("r1");
    // at(2) = clip index 2 → second recording (r2, has title)
    const second = p!.at(2);
    expect(second.title).toBe("Good Title");
    expect(second.itemId).toBe("r2");
  });

  it("returns 'Untitled' in jobFixed when the recording's title is empty", async () => {
    const pa = makePlayAll({
      save: async (_n, _b, _m) => "gap.wav",
      load: async () => [item("r1", ""), item("r2", "Good Title")],
      bell: async () => false,
      duration: async () => 10,
    });
    const job = pa.jobFixed(60);
    const p = await job.prepare();
    expect(p).not.toBeNull();
    // at(0) = first recording in fixed-time mode
    const first = p!.at(0);
    expect(first.title).toBe("Untitled");
    expect(first.itemId).toBe("r1");
  });
});
