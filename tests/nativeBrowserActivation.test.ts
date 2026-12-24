import { afterEach, describe, expect, it, vi } from "vitest";
import { makeNowPlaying, type PlayJob } from "@/native/src/player/nowPlaying";
import { audio } from "@/native/src/seams/audio.web";

let gesture = false;
class GestureAudio {
  static instances: GestureAudio[] = [];
  src = "";
  duration = 1;
  currentTime = 0;
  ended = false;
  onplay: (() => void) | null = null;
  onpause: (() => void) | null = null;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ontimeupdate: (() => void) | null = null;
  onloadeddata: (() => void) | null = null;
  oncanplay: (() => void) | null = null;
  onplaying: (() => void) | null = null;
  unlocked = false;
  played: string[] = [];
  constructor() { GestureAudio.instances.push(this); }
  play() {
    if (gesture) this.unlocked = true;
    if (!this.unlocked) return Promise.reject({ name: "NotAllowedError" });
    this.played.push(this.src);
    this.onplay?.();
    this.onplaying?.();
    return Promise.resolve();
  }
  pause() {}
  removeAttribute() { this.src = ""; }
}

const job = (id: string, gate: Promise<void>): PlayJob => ({
  id, title: id, route: "/library", empty: "Empty",
  async prepare() {
    await gate;
    return { clips: [`${id}.wav`], loop: false, at: () => ({ title: id, position: 1, total: 1, itemId: id }) };
  },
});

afterEach(() => { vi.unstubAllGlobals(); GestureAudio.instances = []; gesture = false; });

describe("web playback user activation", () => {
  it.each(["first-home-item", "selected-row"])("starts %s after asynchronous preparation", async (id) => {
    vi.stubGlobal("Audio", GestureAudio);
    const player = makeNowPlaying(audio);
    const { promise: gate, resolve: finish } = Promise.withResolvers<void>();
    gesture = true;
    const pending = player.play(job(id, gate));
    gesture = false;
    expect(GestureAudio.instances[0].played).toHaveLength(1);
    finish();
    await pending;
    expect(player.state()).toMatchObject({ status: "playing", itemId: id });
    expect(GestureAudio.instances).toHaveLength(1);
    expect(GestureAudio.instances[0].played.at(-1)).toBe(`${id}.wav`);
    player.stop();
  });

  it("does not start a superseded preparation", async () => {
    vi.stubGlobal("Audio", GestureAudio);
    const player = makeNowPlaying(audio);
    const { promise: gate, resolve: finish } = Promise.withResolvers<void>();
    gesture = true;
    const first = player.play(job("first", gate));
    const second = player.play(job("second", Promise.resolve()));
    gesture = false;
    await second;
    finish();
    await first;
    expect(player.state()).toMatchObject({ status: "playing", itemId: "second" });
    expect(GestureAudio.instances[0].played).not.toContain("first.wav");
    expect(GestureAudio.instances[1].played).toContain("second.wav");
    player.stop();
  });
});
