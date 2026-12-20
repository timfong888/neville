// #161: one app-level audio controller, so playback outlives screens, with the Library's "Play all on loop"
// as one job it runs. Both are framework-free and take the audio seam as input, so they are tested with fakes.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Manifestation } from "@/lib/library/model";
import { DEFAULT_GAP_MS, LOOP_GAP_MS, playerGapName, playlistGapName } from "@/native/src/player/loop";
import { type PlayJob, type Prepared, makeNowPlaying, showsBar } from "@/native/src/player/nowPlaying";
import { makePlayAll } from "@/native/src/player/playAll";
import type { PlayState } from "@/native/src/seams/types";

const h = vi.hoisted(() => ({
  manifestations: [] as unknown[],
  uris: {} as Record<string, string | null>,
  kept: [] as string[],
}));
vi.mock("@/native/src/seams/library", () => ({
  library: { load: async () => ({ manifestations: h.manifestations }), audioUri: async (id: string) => h.uris[id] ?? null },
}));
vi.mock("@/native/src/seams/audio", () => ({
  audio: { keep: async (name: string, src: string) => (h.kept.push(name), `kept:${src}`) },
}));
import { libraryRecordings } from "@/native/src/player/copies";

const items = [
  { id: "c", src: "c.wav", title: "Calm" },
  { id: "b", src: "b.wav", title: "Brave" },
  { id: "a", src: "a.wav", title: "Awake" },
];

type Opts = { title: string; loop?: boolean; onState(s: PlayState): void };
type FakeMC = { start: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn>; resume: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> };
function fakeMC(): FakeMC { return { start: vi.fn(), pause: vi.fn(), resume: vi.fn(), stop: vi.fn() }; }
function fake(mc?: FakeMC) {
  const opens: Array<{ srcs: string[]; o: Opts; play: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }> = [];
  let count = 0;
  const audio = {
    configure: async () => undefined,
    opened: () => count,
    release() {},
    open: (srcs: string[], o: Opts) => {
      count++;
      const s = { srcs, o, play: vi.fn(), pause: vi.fn(), stop: vi.fn() };
      opens.push(s);
      return s;
    },
  };
  const np = makeNowPlaying(audio, mc);
  const states = [np.state()];
  np.subscribe(() => states.push(np.state()));
  return { np, opens, states, otherOpens: () => void count++ };
}
const job = (id: string, over: Partial<PlayJob> = {}): PlayJob => ({
  id, title: `Lock ${id}`, route: `/player/${id}`, empty: "Nothing here.",
  prepare: async () => ({ clips: [`${id}.wav`, "gap", `${id}.wav`], loop: id === "all", at: (i) => ({ title: `T${id}${i}`, position: i + 1, total: 3, itemId: id }) }),
  ...over,
});
const st = (index: number, over: Partial<PlayState> = {}): PlayState => ({ playing: true, index, ended: false, ...over });

describe("the app-level controller", () => {
  it("opens one session and shows what is playing, the lock screen title and the loop flag", async () => {
    const f = fake();
    await f.np.play(job("all"));
    expect(f.states.map((x) => x.status).slice(-2)).toEqual(["preparing", "playing"]);
    expect(f.opens).toHaveLength(1);
    expect(f.opens[0]).toMatchObject({ srcs: ["all.wav", "gap", "all.wav"], o: { title: "Lock all", loop: true } });
    expect(f.opens[0].play).toHaveBeenCalledTimes(1);
    expect(f.np.state()).toMatchObject({ status: "playing", id: "all", title: "Tall0", route: "/player/all", position: 1, total: 3, loop: true });
  });

  it("keeps playing and following the session with no screen involved (acceptance 1)", async () => {
    vi.useFakeTimers();
    const f = fake();
    await f.np.play(job("m1"));
    f.opens[0].o.onState(st(2));
    expect(f.np.state()).toMatchObject({ status: "playing", index: 2, title: "Tm12", position: 3 });
    // External pause (lock screen) → stopped-mid after 50 ms wrap-detect confirms real pause.
    f.opens[0].o.onState(st(2, { playing: false }));
    await vi.advanceTimersByTimeAsync(51);
    expect(f.np.state().status).toBe("stopped-mid");
    expect(f.opens[0].stop).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("calls mc.start(2) when job has music=true (music lifecycle owned by nowPlaying, PR2)", async () => {
    const mc = fakeMC();
    const f = fake(mc);
    await f.np.play(job("m1", { prepare: async () => ({ ...(await job("m1").prepare())!, music: true }) }));
    expect(mc.start).toHaveBeenCalledWith(2);
  });

  it("calls mc.stop(1) when job has music=false (no music session)", async () => {
    const mc = fakeMC();
    const f = fake(mc);
    await f.np.play(job("m1")); // no music
    expect(mc.stop).toHaveBeenCalledWith(1);
  });

  it("shows the bar while playing, and not before or after Stop (acceptance 2)", async () => {
    vi.useFakeTimers();
    const f = fake();
    expect(showsBar(f.np.state())).toBe(false);
    const starting = f.np.play(job("m1"));
    expect(showsBar(f.np.state())).toBe(false);
    await starting;
    expect(showsBar(f.np.state())).toBe(true);
    f.opens[0].o.onState(st(0, { playing: false }));
    // External pause → stopped-mid after 50 ms wrap-detect confirms real pause.
    await vi.advanceTimersByTimeAsync(51);
    expect(f.np.state().status).toBe("stopped-mid");
    expect(showsBar(f.np.state())).toBe(true);
    f.np.stop();
    expect(showsBar(f.np.state())).toBe(false);
    expect(f.opens[0].stop).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("starting a second job stops the first, so two never play, and ignores the first's late reports (acceptance 3)", async () => {
    const f = fake();
    await f.np.play(job("m1"));
    await f.np.play(job("m2"));
    expect(f.opens[0].stop).toHaveBeenCalledTimes(1);
    expect(f.np.state()).toMatchObject({ id: "m2", status: "playing" });
    f.opens[0].o.onState(st(1));
    f.opens[0].o.onState(st(1, { ended: true }));
    expect(f.np.state()).toMatchObject({ id: "m2", status: "playing", index: 0 });
  });

  it("goes quiet, with no note, when another session replaces it", async () => {
    const f = fake();
    await f.np.play(job("m1"));
    f.opens[0].o.onState({ playing: false, index: 0, ended: true, replaced: true });
    expect(f.np.state()).toMatchObject({ status: "idle", id: "", note: "" });
  });

  it("says Finished when a non-looping session ends, keeping which job it was", async () => {
    const f = fake();
    await f.np.play(job("m1"));
    f.opens[0].o.onState({ playing: false, index: 2, ended: true });
    expect(f.np.state()).toMatchObject({ status: "idle", id: "m1", note: "Finished." });
  });

  it("stops with a note when a clip cannot be played, and can start again", async () => {
    const f = fake();
    await f.np.play(job("m1"));
    f.opens[0].o.onState({ playing: false, index: 0, ended: false, failed: true });
    expect(f.opens[0].stop).toHaveBeenCalled();
    expect(f.np.state()).toMatchObject({ status: "idle", note: "This recording could not be played." });
    await f.np.play(job("m1"));
    expect(f.opens).toHaveLength(2);
  });

  it("pause → stopped-mid, resume → playing, stop → idle; no toggle", async () => {
    const f = fake();
    await f.np.play(job("m1"));
    expect(f.np.state().status).toBe("playing");
    expect("toggle" in f.np).toBe(false);
    f.np.pause();
    expect(f.opens[0].pause).toHaveBeenCalledTimes(1);
    expect(f.np.state().status).toBe("stopped-mid");
    f.np.resume();
    expect(f.opens[0].play).toHaveBeenCalledTimes(2);
    expect(f.np.state().status).toBe("playing");
    f.np.stop();
    expect(f.opens[0].stop).toHaveBeenCalledTimes(1);
    expect(f.np.state().status).toBe("idle");
  });

  it("stop(id) only stops that job", async () => {
    const f = fake();
    await f.np.play(job("m1"));
    f.np.stop("all");
    expect(f.np.state().status).toBe("playing");
    f.np.stop("m1");
    expect(f.np.state().status).toBe("idle");
  });

  it("opens nothing, with the job's message, when there is nothing to play", async () => {
    const f = fake();
    await f.np.play(job("all", { prepare: async () => null }));
    expect(f.opens).toHaveLength(0);
    expect(f.np.state()).toMatchObject({ status: "idle", id: "all", note: "Nothing here." });
  });

  it("a session that opens while this one is preparing wins; this one does not start over it", async () => {
    const f = fake();
    let release: (p: Prepared) => void = () => undefined;
    const starting = f.np.play(job("m1", { prepare: () => new Promise((r) => (release = r)) }));
    await new Promise((r) => setTimeout(r, 0));
    f.otherOpens();
    release((await job("m2").prepare())!);
    await starting;
    expect(f.opens).toHaveLength(0);
    expect(f.np.state().status).toBe("idle");
  });

  it("opens nothing when stopped while preparing, and says so when preparing fails", async () => {
    const f = fake();
    const starting = f.np.play(job("m1"));
    f.np.stop();
    await starting;
    expect(f.opens).toHaveLength(0);
    await f.np.play(job("m1", { prepare: async () => Promise.reject(new Error("disk")) }));
    expect(f.np.state()).toMatchObject({ status: "idle", note: "Could not start playing." });
    await f.np.play(job("m1"));
    expect(f.opens).toHaveLength(1);
  });
});

describe("Play all on loop, as a job (#157)", () => {
  const saved: string[] = [];
  const make = (load: () => Promise<typeof items>, opts: { music?: boolean } = {}) =>
    makePlayAll({ save: async (name) => (saved.push(name), `file:${name}`), load, bell: async () => true, ...opts });
  beforeEach(() => void (saved.length = 0));

  it("is every recording once in the Library's order, a gap after each, looping, with its own gap clip name", async () => {
    const p = await make(async () => items).job.prepare();
    // The bell is On by default (#177), so the gap is the bell's clip.
    const gap = `file:${playlistGapName(true)}`;
    expect(p?.clips).toEqual(["c.wav", gap, "b.wav", gap, "a.wav", gap]);
    expect(p?.loop).toBe(true);
    expect(saved).toEqual([playlistGapName(true)]);
    const players = [false, true].flatMap((l) => [false, true].map((b) => playerGapName(l, b)));
    expect(players).not.toContain(playlistGapName(true));
    expect(players).not.toContain(playlistGapName(false));
    expect(LOOP_GAP_MS).toBe(DEFAULT_GAP_MS);
  });

  it("follows the session to the recording playing; a gap shows the one before it, and the wrap returns to the first", async () => {
    const p = await make(async () => items).job.prepare();
    expect([0, 1, 2, 3, 4, 5, 0].map((i) => p?.at(i).title)).toEqual(["Calm", "Calm", "Brave", "Brave", "Awake", "Awake", "Calm"]);
    expect(p?.at(2)).toEqual({ title: "Brave", position: 2, total: 3, itemId: "b" });
  });

  it("a Library change tells subscribers and outdates a build under way, which stops copying", async () => {
    const seen: boolean[] = [];
    let release: () => void = () => undefined;
    const p = makePlayAll({
      save: async (name) => `file:${name}`,
      bell: async () => true,
      load: async (gone) => {
        await new Promise<void>((r) => (release = r));
        seen.push(gone());
        return items;
      },
    });
    const told = vi.fn();
    p.subscribe(told);
    const first = p.prepare();
    p.reset();
    expect(told).toHaveBeenCalledTimes(1);
    release();
    await new Promise((r) => setTimeout(r, 0));
    release();
    await first;
    expect(seen[0]).toBe(true);
    expect(seen[1]).toBe(false);
  });

  it("has nothing to play for an empty Library, copies once until reset, and retries after a failed read", async () => {
    const empty = make(async () => []);
    expect(await empty.job.prepare()).toBeNull();
    let loads = 0;
    let fail = true;
    const p = make(async () => (loads++, fail ? Promise.reject(new Error("disk")) : items));
    await expect(p.prepare()).rejects.toThrow();
    fail = false;
    await p.prepare();
    await p.prepare();
    expect(loads).toBe(2);
    p.reset();
    await p.prepare();
    expect(loads).toBe(3);
  });

  // Regression test for issue #434: switching music mid-playlist did not work because the
  // library-subscriber and watchdog rebuild paths used jobFrom/jobFixed, which called buildFrom
  // without the music field. The fix threads d.music through buildFrom so every job carries it.
  it("jobFrom prepared result carries music: true so a library rebuild re-attaches the music bed (#434)", async () => {
    const p = make(async () => items, { music: true });
    const prepared = await p.jobFrom(null).prepare();
    expect(prepared?.music).toBe(true);
  });

  it("job prepared result also carries music when configured (#434)", async () => {
    const p = make(async () => items, { music: true });
    const prepared = await p.job.prepare();
    expect(prepared?.music).toBe(true);
  });

  it("music is absent (undefined) when not configured — no accidental attachment (#434)", async () => {
    const p = make(async () => items);
    const prepared = await p.jobFrom(null).prepare();
    expect(prepared?.music).toBeUndefined();
  });

  it("jobFixed fixed-time result also carries music: true (#434 P3)", async () => {
    // Uses duration so the fixed-time code path is taken (not the loop fallback).
    const pa = makePlayAll({
      save: async (name) => `file:${name}`,
      load: async () => items,
      bell: async () => false,
      music: true,
      duration: async () => 60,
    });
    const prepared = await pa.jobFixed(999).prepare();
    expect(prepared?.music).toBe(true); // FAILS without fix (fixed-time path drops music)
  });
});

describe("the Library's recordings", () => {
  beforeEach(() => {
    h.kept.length = 0;
    const m = (id: string, title: string, hasAudio: boolean, createdAt: number) => ({ id, title, hasAudio, createdAt, updatedAt: createdAt, lines: [], voiceName: "", voiceId: "", want: "", firstName: "" }) as Manifestation;
    h.manifestations = [m("old", "Old", true, 1), m("none", "No audio", false, 2), m("new", "New", true, 3)];
    h.uris = { old: "u-old", new: "u-new" };
  });

  it("are the ones with audio, newest first, each copied once", async () => {
    const got = await libraryRecordings(() => false);
    expect(got.map((i) => i.id)).toEqual(["new", "old"]);
    expect(got.map((i) => i.src)).toEqual(["kept:u-new", "kept:u-old"]);
    expect(h.kept).toEqual(["player-loop-0-", "player-loop-1-"]);
  });
});

it("the Player reads a stored All as Off", async () => {
  const { playerLoop } = await import("@/native/src/player/loop");
  expect([playerLoop("all"), playerLoop("one"), playerLoop(null)]).toEqual(["off", "one", "off"]);
});
