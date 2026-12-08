// #184: only one background music player ever runs. One module owns it; a change stops and
// unloads the current player first; a load that finishes after a later choice never plays.
// PR2: replaced attach()/Follower API with start/pause/resume/stop (issue 509).
import { describe, expect, it, vi } from "vitest";
import { type MusicEngine, type MusicHandle, type Track, makeMusicPlayer } from "@/native/src/player/musicPlayer";

type Fn = ReturnType<typeof vi.fn>;
type Fake = MusicHandle & {
  id: string; volume: number; removed: boolean;
  play: Fn; pause: Fn; remove: Fn; setVolume: Fn; fade: Fn; fadePause: Fn; fadeResume: Fn;
};

/** Engine whose loads finish when the test calls finish(n). */
function rig() {
  const made: Fake[] = [];
  const waiting: Array<{ ok(): void; fail(): void }> = [];
  const engine: MusicEngine = {
    load: (src, volume) =>
      new Promise<MusicHandle>((resolve, reject) => {
        const fake: Fake = {
          id: String(src), volume, removed: false,
          play: vi.fn(),
          pause: vi.fn(),
          setVolume: vi.fn((v: number) => void (fake.volume = v)),
          remove: vi.fn(() => void (fake.removed = true)),
          fade: vi.fn(),
          fadePause: vi.fn(),
          fadeResume: vi.fn(),
        };
        made.push(fake);
        waiting.push({ ok: () => resolve(fake), fail: () => ((fake.removed = true), reject(new Error("load"))) });
      }),
  };
  const finish = async (n: number) => {
    waiting[n].ok();
    await Promise.resolve();
    await Promise.resolve();
  };
  const alive = () => made.filter((m) => !m.removed);
  return { engine, made, waiting, finish, alive };
}

const A: Track = { id: "night-tide", src: "a.mp3", volume: 0.3 };
const B: Track = { id: "rise", src: "b.mp3", volume: 0.3 };
const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };

describe("start / pause / resume / stop — new API (#184, issue 509 PR2)", () => {
  it("start() loads the target and plays with a fade-in", async () => {
    const r = rig();
    const p = makeMusicPlayer(r.engine);
    p.setTarget(A);
    p.start(2);
    // The load starts synchronously (Promise constructor runs), but hasn't resolved yet.
    expect(r.made).toHaveLength(1);
    expect(r.made[0].fadeResume).not.toHaveBeenCalled(); // not playing yet
    await r.finish(0);
    expect(r.made[0].fadeResume).toHaveBeenCalledWith(A.volume, 2);
    expect(r.alive()).toHaveLength(1);
    expect(p.view()).toMatchObject({ choice: "night-tide", active: true });
  });

  // start() with no target records session intent (active=true) so that setTarget() arriving
  // later (user picks a track during playback) starts music immediately — P1 4813188561 fix.
  it("start() with no target records intent; setTarget() then loads at once (P1 4813188561)", async () => {
    const r = rig();
    const p = makeMusicPlayer(r.engine);
    p.start(2);
    expect(r.made).toHaveLength(0);     // no load yet — no target
    expect(p.view().active).toBe(true); // session intent is recorded
    p.setTarget(A);
    await Promise.resolve(); await Promise.resolve(); // let engine.load() resolve
    expect(r.made).toHaveLength(1);     // track loaded once target arrived
    expect(p.view()).toMatchObject({ active: true, choice: "night-tide" });
  });

  // ── Regression test 2 (issue 509 PR2): same track already in session → no-op.
  // This is the wrap and rebuild case: nowPlaying calls start() again on the same running session.
  // Before PR2, the old attach() API would create a new Follower, releasing the old one.
  // After PR2, start() when hasSession=true is a no-op — no reload, no restart.
  it("start() with same track when already in session: no-op — the loop-wrap rebuild case (issue 509)", async () => {
    const r = rig();
    const p = makeMusicPlayer(r.engine);
    p.setTarget(A);
    p.start(2);
    await r.finish(0);
    expect(r.made).toHaveLength(1);
    expect(r.alive()).toHaveLength(1);

    // Second start() on same track, hasSession=true → no-op.
    p.start(2);
    expect(r.made).toHaveLength(1); // no new load
    expect(r.alive()).toHaveLength(1); // same player
    expect(r.made[0].remove).not.toHaveBeenCalled();
  });

  it("start() when paused resumes with the requested fade", async () => {
    const r = rig();
    const p = makeMusicPlayer(r.engine);
    p.setTarget(A);
    p.start(0);
    await r.finish(0);
    p.pause();
    p.start(1.5); // resume with 1.5 s fade
    expect(r.made[0].fadeResume).toHaveBeenCalledWith(A.volume, 1.5);
  });

  it("pause() fades the music out 0.4 s", async () => {
    const r = rig();
    const p = makeMusicPlayer(r.engine);
    p.setTarget(A);
    p.start(0);
    await r.finish(0);
    p.pause();
    expect(r.made[0].fadePause).toHaveBeenCalledWith(0.4);
    expect(r.made[0].pause).not.toHaveBeenCalled();
  });

  it("pause() is a no-op when already paused", async () => {
    const r = rig();
    const p = makeMusicPlayer(r.engine);
    p.setTarget(A);
    p.start(0);
    await r.finish(0);
    p.pause();
    p.pause(); // second call: no-op
    expect(r.made[0].fadePause).toHaveBeenCalledTimes(1);
  });

  it("resume() fades the music back in 0.4 s", async () => {
    const r = rig();
    const p = makeMusicPlayer(r.engine);
    p.setTarget(A);
    p.start(0);
    await r.finish(0);
    p.pause();
    p.resume();
    expect(r.made[0].fadeResume).toHaveBeenCalledWith(A.volume, 0.4);
  });

  it("resume() is a no-op when already playing", async () => {
    const r = rig();
    const p = makeMusicPlayer(r.engine);
    p.setTarget(A);
    p.start(0);
    await r.finish(0);
    const before = r.made[0].fadeResume.mock.calls.length;
    p.resume(); // already playing
    expect(r.made[0].fadeResume.mock.calls.length).toBe(before);
  });

  it("stop(1) triggers fade(1); player stays alive during fade", async () => {
    const r = rig();
    const p = makeMusicPlayer(r.engine);
    p.setTarget(A);
    p.start(0);
    await r.finish(0);
    p.stop(1);
    expect(r.made[0].fade).toHaveBeenCalledWith(1, expect.any(Function));
    expect(r.made[0].remove).not.toHaveBeenCalled();
    expect(p.view().active).toBe(false);
  });

  it("stop(5) triggers fade(5) — natural-end duration (issue 509 PR2)", async () => {
    const r = rig();
    const p = makeMusicPlayer(r.engine);
    p.setTarget(A);
    p.start(0);
    await r.finish(0);
    p.stop(5);
    expect(r.made[0].fade).toHaveBeenCalledWith(5, expect.any(Function));
  });

  // ── Regression test 4 (issue 509 PR2): stop → start within fadeSec cancels the fade.
  // Before PR2, nowPlaying.end() called bed.close() → remove(), so start() always reloaded.
  // After PR2, the fading handle is cancelled and ramped back up without a reload.
  it("stop(1) → start(2): cancels fade, ramps back to volume in 0.4 s — quick-restart case (issue 509)", async () => {
    const r = rig();
    const p = makeMusicPlayer(r.engine);
    p.setTarget(A);
    p.start(0);
    await r.finish(0);
    p.stop(1);
    expect(r.made[0].fade).toHaveBeenCalledWith(1, expect.any(Function));

    // start() within the fade window cancels the fade and ramps back up.
    p.start(2);
    expect(r.made[0].fadeResume).toHaveBeenCalledWith(A.volume, 0.4);
    expect(r.made[0].remove).not.toHaveBeenCalled();
    expect(r.alive()).toHaveLength(1);
    expect(p.view().active).toBe(true);
  });

  it("stop() when off is a no-op", () => {
    const r = rig();
    const p = makeMusicPlayer(r.engine);
    p.setTarget(A);
    p.stop(1);
    expect(r.made).toHaveLength(0);
  });

  it("setTarget(undefined) while playing removes the player immediately", async () => {
    const r = rig();
    const p = makeMusicPlayer(r.engine);
    p.setTarget(A);
    p.start(0);
    await r.finish(0);
    p.setTarget(undefined);
    expect(r.alive()).toHaveLength(0);
    // Session is still open (hasSession=true); only stop() closes it. Choice is "none" (no target).
    expect(p.view().choice).toBe("none");
  });

  it("setTarget(B) while playing A: A is removed immediately, B loads and plays", async () => {
    const r = rig();
    const p = makeMusicPlayer(r.engine);
    p.setTarget(A);
    p.start(0);
    await r.finish(0);
    p.setTarget(B);
    expect(r.made[0].remove).toHaveBeenCalledTimes(1);
    await r.finish(1);
    expect(r.alive().map((m) => m.id)).toEqual(["b.mp3"]);
  });

  it("a load that finishes after stop() is released and never plays", async () => {
    const r = rig();
    const p = makeMusicPlayer(r.engine);
    p.setTarget(A);
    p.start(0);
    // Load is in flight. stop() before it finishes.
    p.stop(1); // no handle yet → no fade, token bumped
    await r.finish(0); // stale load resolves: mine !== token → drop
    expect(r.made[0].remove).toHaveBeenCalledTimes(1);
    expect(r.made[0].fadeResume).not.toHaveBeenCalled();
  });

  it("rapid setTarget(A) → setTarget(B): only B loads and plays", async () => {
    const r = rig();
    const p = makeMusicPlayer(r.engine);
    p.setTarget(A);
    p.start(0);
    p.setTarget(B);
    await r.finish(1); // B's load
    await r.finish(0); // A's stale load
    expect(r.alive().map((m) => m.id)).toEqual(["b.mp3"]);
    expect(r.made[0].fadeResume).not.toHaveBeenCalled();
  });

  it("same track at a new volume calls setVolume, no reload", async () => {
    const r = rig();
    const p = makeMusicPlayer(r.engine);
    p.setTarget(A);
    p.start(0);
    await r.finish(0);
    p.setTarget({ ...A, volume: 0.1 });
    expect(r.made).toHaveLength(1);
    expect(r.made[0].setVolume).toHaveBeenCalledWith(0.1);
  });

  it("a volume change while loading is applied when load completes", async () => {
    const r = rig();
    const p = makeMusicPlayer(r.engine);
    p.setTarget(A);
    p.start(0);
    p.setTarget({ ...A, volume: 0.05 });
    await r.finish(0);
    expect(r.made).toHaveLength(1);
    expect(r.made[0].volume).toBe(0.05);
  });

  it("a track that cannot load leaves Off, next choice still works", async () => {
    const r = rig();
    const p = makeMusicPlayer(r.engine);
    p.setTarget(A);
    p.start(0);
    r.waiting[0].fail();
    await flush();
    expect(p.view().choice).toBe("none");
    p.setTarget(B);
    p.start(0);
    await r.finish(1);
    expect(p.view().choice).toBe("rise");
    expect(r.alive()).toHaveLength(1);
  });

  // ── Regression test: failed load → start() retries the same target (issue 596 P1).
  // Session stays alive after failure (hasSession=true, active=true) so setTarget() can retry.
  // start() must also retry: when hasSession=true but nothing is loaded or loading, sync() is
  // called again rather than taking the no-op branch.
  it("failed load → start() on same target retries the load", async () => {
    const r = rig();
    const p = makeMusicPlayer(r.engine);
    p.setTarget(A);
    p.start(0);
    r.waiting[0].fail(); // first load fails
    await flush();
    expect(p.view().active).toBe(true); // session preserved after failure

    // start() on the same target must retry (not take the hasSession no-op branch).
    p.start(0);
    await r.finish(1);
    expect(p.view().choice).toBe("night-tide");
    expect(r.alive()).toHaveLength(1);
  });

  it("subscribe() notifies on start (active changes); unsubscribed listener receives nothing", () => {
    const r = rig();
    const p = makeMusicPlayer(r.engine);
    const seen = vi.fn();
    const off = p.subscribe(seen);
    p.setTarget(A);
    p.start(0); // active: false → true → notified
    expect(seen).toHaveBeenCalled();
    const n = seen.mock.calls.length;
    off();
    p.setTarget(B); // triggers new load/release, but subscriber is gone
    expect(seen.mock.calls.length).toBe(n);
  });

  it("view is the same object until something changes", () => {
    const r = rig();
    const p = makeMusicPlayer(r.engine);
    const v = p.view();
    p.setTarget(undefined);
    expect(p.view()).toBe(v);
  });
});
