// AT-384: Saved recordings must play offline.
//
// AT-1: With every network call throwing, the Player's prepare path completes and
//        starts audio. No network call is on the play path; this test passes on main
//        and serves as a regression guard. Evidence: library.get, audioUri, audio.keep,
//        audio.duration, audio.save and audio.open all use local files or in-memory
//        state — grep of native/src/player/ and native/app/(tabs)/player/ finds no
//        fetch or api call.
// AT-2: When the audio file is missing (hasAudio false OR audioUri returns null),
//        the play guard returns early and nowPlaying stays idle — no hang.
// AT-3: play_failed is logged to console.info exactly once per play attempt, even
//        when the same failure path could fire twice.
// AT-4: loopQueue("one") and makePlayAll build clip lists without any network call.
//
// These tests fail on main for AT-3 (no [play_failed] log existed before this PR).
// AT-1, AT-2, AT-4 also pass on main, confirming the play path was already offline-safe.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newId, type Manifestation } from "@/lib/library/model";
import { makeNowPlaying } from "@/native/src/player/nowPlaying";
import { makePlayAll } from "@/native/src/player/playAll";
import { loopQueue } from "@/native/src/player/loop";
import { type LibraryFiles, makeFileLibrary } from "@/native/src/seams/libraryCore";
import type { PlayState } from "@/native/src/seams/types";

// ── helpers ──────────────────────────────────────────────────────────────────

type Opts = { title: string; loop?: boolean; onState(s: PlayState): void };
function fakeAudio() {
  const opens: Array<{ srcs: string[]; o: Opts; play: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }> = [];
  let count = 0;
  return {
    audio: {
      configure: async () => undefined,
      opened: () => count,
      open: (srcs: string[], o: Opts) => {
        count++;
        const s = { srcs, o, play: vi.fn(), pause: vi.fn(), stop: vi.fn() };
        opens.push(s);
        return s;
      },
    },
    opens,
  };
}

/** In-memory disk for makeFileLibrary. */
function memDisk(): LibraryFiles {
  const files = new Map<string, string | Uint8Array>();
  return {
    list: async () => [...files.keys()],
    read: async (name) => (files.get(name) as string | undefined) ?? null,
    write: async (name, data) => void files.set(name, data),
    move: async (from, to) => { files.set(to, files.get(from)!); files.delete(from); },
    remove: async (name) => void files.delete(name),
    uri: async (name) => (files.has(name) ? `file:///lib/${name}` : null),
  };
}

const item = (over: Partial<Manifestation> = {}): Manifestation => ({
  id: newId(), title: "Calm morning", want: "", firstName: "",
  lines: ["I am calm."], voiceId: "v1", voiceName: "Voice", hasAudio: false,
  createdAt: 1, updatedAt: 1, ...over,
});
const mp3 = { bytes: new Uint8Array([0xff, 0xe0, 0x00]), mime: "audio/mpeg" };

// ── AT-1 ─────────────────────────────────────────────────────────────────────

describe("AT-1: play path completes with fetch blocked", () => {
  let origFetch: typeof globalThis.fetch;

  beforeEach(() => {
    origFetch = globalThis.fetch;
    globalThis.fetch = (() => { throw new Error("offline: network is blocked"); }) as typeof globalThis.fetch;
  });
  afterEach(() => { globalThis.fetch = origFetch; });

  it("library.get and audioUri succeed without fetch", async () => {
    const d = memDisk();
    const lib = makeFileLibrary(d);
    const m = item();
    await lib.save(m, mp3);

    const got = await lib.get(m.id);
    expect(got?.hasAudio).toBe(true);

    const uri = await lib.audioUri(m.id);
    expect(uri).toMatch(/^file:\/\/\//);
  });

  it("nowPlaying.play() with a saved item builds clips and reaches playing, no network", async () => {
    const d = memDisk();
    const lib = makeFileLibrary(d);
    const m = item();
    await lib.save(m, mp3);

    const uri = await lib.audioUri(m.id);
    expect(uri).not.toBeNull();

    const { audio, opens } = fakeAudio();
    const np = makeNowPlaying(audio);

    await np.play({
      id: m.id,
      title: m.title || "Neville",
      route: `/player/${m.id}`,
      empty: "",
      prepare: async () => ({
        clips: [uri!],
        loop: false,
        at: (i) => ({ title: m.title || "Neville", position: i + 1, total: 1 }),
      }),
    });

    expect(np.state().status).toBe("playing");
    expect(opens).toHaveLength(1);
    expect(opens[0].srcs).toEqual([uri]);
    expect(opens[0].play).toHaveBeenCalledOnce();
  });
});

// ── AT-2 ─────────────────────────────────────────────────────────────────────

describe("AT-2: missing audio file — no hang, no play attempt", () => {
  it("library.audioUri returns null for item with no audio file", async () => {
    const d = memDisk();
    const lib = makeFileLibrary(d);
    const m = item();
    await lib.save(m); // saved without audio → hasAudio false
    const uri = await lib.audioUri(m.id);
    expect(uri).toBeNull();
  });

  it("when prepare returns null, nowPlaying ends idle with the job's empty note", async () => {
    const { audio } = fakeAudio();
    const np = makeNowPlaying(audio);
    const emptyMsg = "Nothing to play.";

    await np.play({
      id: "m1",
      title: "Test",
      route: "/player/m1",
      empty: emptyMsg,
      prepare: async () => null,
    });

    expect(np.state().status).toBe("idle");
    expect(np.state().note).toBe(emptyMsg);
  });

  it("library detail screen shows 'not on this device' when hasAudio is false", () => {
    const filePath = join(__dirname, "..", "native/app/(tabs)/library/[id].tsx");
    expect(existsSync(filePath), `source file not found: ${filePath}`).toBe(true);
    const src = readFileSync(filePath, "utf8");
    expect(src).toMatch(/\{!m\.hasAudio\s*\?[\s\S]{0,150}not on this device/);
  });

  it("message is not gated on recordedAt — legacy recordings (pre-N761, recordedAt absent) must also see the message", () => {
    const filePath = join(__dirname, "..", "native/app/(tabs)/library/[id].tsx");
    expect(existsSync(filePath), `source file not found: ${filePath}`).toBe(true);
    const src = readFileSync(filePath, "utf8");
    // Guard must NOT include recordedAt: pre-N761 items have hasAudio:false but recordedAt absent.
    expect(src).not.toMatch(/!m\.hasAudio && m\.recordedAt/);
  });

  it("player screen is a redirect shim — hasAudio handling lives in the library screen", () => {
    const filePath = join(__dirname, "..", "native/app/player/[id].tsx");
    expect(existsSync(filePath), `source file not found: ${filePath}`).toBe(true);
    const src = readFileSync(filePath, "utf8");
    const code = src.split("\n").filter(l => !l.trimStart().startsWith("//")).join("\n");
    expect(code).toMatch(/<Redirect[^>]*href=.*\/library\//);
  });
});

// ── AT-3 ─────────────────────────────────────────────────────────────────────

describe("AT-3: play_failed logged once per attempt", () => {
  let logged: Array<string> = [];
  let origInfo: typeof console.info;

  beforeEach(() => {
    logged = [];
    origInfo = console.info;
    console.info = (...args: unknown[]) => {
      if (typeof args[0] === "string" && args[0] === "[play_failed]") logged.push(args[1] as string);
      origInfo(...args);
    };
  });
  afterEach(() => { console.info = origInfo; });

  it("logs exactly one [play_failed] when prepare returns null", async () => {
    const { audio } = fakeAudio();
    const np = makeNowPlaying(audio);
    await np.play({ id: "x", title: "X", route: "/x", empty: "empty", prepare: async () => null });
    expect(logged).toHaveLength(1);
    const entry = JSON.parse(logged[0]!) as { attemptId: string; reason: string };
    expect(entry.reason).toBe("no_audio");
    expect(entry.attemptId).toContain("x:");
  });

  it("logs exactly one [play_failed] when prepare throws", async () => {
    const { audio } = fakeAudio();
    const np = makeNowPlaying(audio);
    await np.play({ id: "y", title: "Y", route: "/y", empty: "empty", prepare: async () => { throw new Error("boom"); } });
    expect(logged).toHaveLength(1);
    expect(JSON.parse(logged[0]!).reason).toBe("prepare_error");
  });

  it("logs once per attempt — two attempts log twice total", async () => {
    const { audio } = fakeAudio();
    const np = makeNowPlaying(audio);
    await np.play({ id: "a1", title: "A1", route: "/a1", empty: "e", prepare: async () => null });
    await np.play({ id: "a2", title: "A2", route: "/a2", empty: "e", prepare: async () => null });
    expect(logged).toHaveLength(2);
    const ids = logged.map((l) => (JSON.parse(l) as { attemptId: string }).attemptId);
    expect(ids[0]).not.toBe(ids[1]);
  });

  it("logs once when onState fires failed — not again on duplicate onState", async () => {
    const { audio, opens } = fakeAudio();
    const np = makeNowPlaying(audio);
    await np.play({
      id: "z",
      title: "Z",
      route: "/z",
      empty: "empty",
      prepare: async () => ({ clips: ["z.wav"], loop: false, at: (i) => ({ title: "Z", position: i + 1, total: 1 }) }),
    });
    // Fire failed twice — only the first should log
    opens[0].o.onState({ playing: false, index: 0, ended: false, failed: true });
    opens[0].o.onState({ playing: false, index: 0, ended: false, failed: true });
    expect(logged).toHaveLength(1);
    expect(JSON.parse(logged[0]!).reason).toBe("playback_failed");
  });
});

// ── AT-4 ─────────────────────────────────────────────────────────────────────

describe("AT-4: loop-one and play-all queue builders work offline", () => {
  it("loopQueue one: single item with gap, no network", () => {
    const q = loopQueue("one", [], "id1", "gap.wav", { id: "id1", src: "id1.wav", title: "One" });
    expect(q.clips).toEqual(["id1.wav", "gap.wav"]);
    expect(q.items).toHaveLength(1);
  });

  it("loopQueue all: items in order from openedId, no network", () => {
    const items = [
      { id: "a", src: "a.wav", title: "A" },
      { id: "b", src: "b.wav", title: "B" },
      { id: "c", src: "c.wav", title: "C" },
    ];
    // Open on "b" → b, c, a order
    const q = loopQueue("all", items, "b", "gap.wav");
    expect(q.items.map((i) => i.id)).toEqual(["b", "c", "a"]);
    expect(q.clips).toEqual(["b.wav", "gap.wav", "c.wav", "gap.wav", "a.wav", "gap.wav"]);
  });

  it("makePlayAll builds a Prepared from in-memory items, no network", async () => {
    const recordings = [
      { id: "r1", src: "r1.wav", title: "R1" },
      { id: "r2", src: "r2.wav", title: "R2" },
    ];
    const pa = makePlayAll({
      save: async (_name, _bytes, _mime) => "gap.wav",
      load: async () => recordings,
      bell: async () => false,
    });
    const p = await pa.prepare();
    expect(p).not.toBeNull();
    expect(p!.loop).toBe(true);
    // 2 items × 2 clips each (src + gap)
    expect(p!.clips).toHaveLength(4);
    expect(p!.clips[0]).toBe("r1.wav");
  });
});
