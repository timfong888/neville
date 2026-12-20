// Issue #728: rename a recording from its screen.
// One group per criterion, then one regression test per PR-730 review finding.
//
// C1: Tapping the pencil icon opens a rename dialog with the current title.
// C2: Save updates only title + updatedAt; script, voice, audio, editCount unchanged.
// C3: Empty / whitespace title is refused with a message; old title kept.
// C4: The input stops at MAX_TITLE characters.
// C5: Playback continues and the now-playing title updates on rename.
// C6: Pencil icon has accessibilityLabel "Rename recording" and ≥44pt touch target.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_TITLE, type Manifestation, applyRename } from "@/lib/library/model";
import { onLibraryChange } from "@/native/src/player/libraryChange";
import { type PlayJob, makeNowPlaying } from "@/native/src/player/nowPlaying";
import { makePlayAll } from "@/native/src/player/playAll";
import { type LibraryFiles, makeFileLibrary } from "@/native/src/seams/libraryCore";
import type { LibraryChange } from "@/native/src/seams/library.types";
import type { PlayState } from "@/native/src/seams/types";

const root = fileURLToPath(new URL("..", import.meta.url));
const detailSrc = readFileSync(join(root, "native/app/(tabs)/library/[id].tsx"), "utf8");

const ID_A = "00000000-0000-0000-0000-00000000000a";
const ID_B = "00000000-0000-0000-0000-00000000000b";
const baseM: Manifestation = {
  id: ID_A, title: "My Recording", want: "test", firstName: "Test", lines: ["line 1", "line 2"],
  voiceId: "v1", voiceName: "Voice", hasAudio: true, createdAt: 1000, updatedAt: 2000, editCount: 3,
};
const mp3 = { bytes: new Uint8Array([1, 2, 3]), mime: "audio/mpeg" };

// ── fakes ────────────────────────────────────────────────────────────────────

type Session = { onState(s: PlayState): void; stops: number; titles: string[] };
/** An audio seam that records each session it opens and every lock-screen title update. */
function fakeAudio() {
  const opens: Session[] = [];
  return {
    opens,
    audio: {
      configure: async () => undefined,
      opened: () => opens.length,
      release() {},
      open(_srcs: string[], o: { title: string; onState(s: PlayState): void }) {
        const s: Session = { onState: o.onState, stops: 0, titles: [] };
        opens.push(s);
        return { play() {}, pause() {}, stop: () => void s.stops++, updateTitle: (t: string) => void s.titles.push(t) };
      },
    },
  };
}
type Item = { id: string; title: string };
/** A job whose clips are the items in order; `at(i)` is item i. */
const jobOf = (id: string, items: Item[]): PlayJob => ({
  id, title: id === "all" ? "Neville" : items[0].title, route: "/library", empty: "",
  prepare: async () => ({ clips: items.map((it) => `clip-${it.id}`), loop: id === "all", at: (i) => ({ title: items[i].title, position: i + 1, total: items.length, itemId: items[i].id }) }),
});
const tick = () => new Promise<void>((r) => setTimeout(r, 0));
/** A controller already playing `items` under job `id`, with the session reporting clip 0. */
async function playing(id: string, items: Item[]) {
  const { audio, opens } = fakeAudio();
  const np = makeNowPlaying(audio);
  await np.play(jobOf(id, items));
  opens[0].onState({ playing: true, index: 0, ended: false });
  return { np, opens, session: opens[0] };
}
/** The Library loop's job builder over a mutable item list, with no copies to make. */
const playAllOver = (items: Item[]) => makePlayAll({ save: async (n) => n, load: async () => items.map((it) => ({ ...it, src: `src-${it.id}` })), bell: async () => false });
const noPlayAll = { reset() {}, jobFrom: () => jobOf("all", []) };
/** The change the store reports for a rename of `m`. */
const renamed = (m: Manifestation, title: string): LibraryChange => ({ id: m.id, title, sameAudio: true });

/** A folder in memory for makeFileLibrary. `failNext` makes the next records write throw, as a full disk would. */
function disk() {
  const files = new Map<string, string | Uint8Array>();
  const d = {
    failNext: false,
    list: async () => [...files.keys()],
    read: async (name: string) => (files.get(name) as string | undefined) ?? null,
    async write(name: string, data: string | Uint8Array) {
      if (d.failNext && name.startsWith("library.json")) { d.failNext = false; throw new Error("disk full"); }
      files.set(name, data);
    },
    move: async (from: string, to: string) => void (files.set(to, files.get(from)!), files.delete(from)),
    remove: async (name: string) => void files.delete(name),
    uri: async (name: string) => (files.has(name) ? `file:///${name}` : null),
  } satisfies LibraryFiles & { failNext: boolean };
  return d;
}

// ── C1: pencil icon opens rename dialog ──────────────────────────────────────

describe("#728 C1: pencil icon opens rename dialog with current title", () => {
  it("the title row has a Rename recording button that opens the dialog with the current title", () => {
    expect(detailSrc).toMatch(/accessibilityLabel="Rename recording"[^\n]*onPress=\{\(\) => \{ setRenameText\(m\.title\)/);
    expect(detailSrc).toMatch(/\{renaming \? \(\s*<Modal/);
  });
});

// ── C2: save updates only title + updatedAt ───────────────────────────────────

describe("#728 C2: save updates title + updatedAt only; script/voice/editCount unchanged", () => {
  it("applyRename changes the cleaned title and updatedAt and nothing else", () => {
    const next = applyRename(baseM, "  New   Title  ", 3000)!;
    expect(next).toEqual({ ...baseM, title: "New Title", updatedAt: 3000 });
  });

  it("the store reports a rename as the same recording, so nothing audible changed", async () => {
    const changes: (LibraryChange | undefined)[] = [];
    const lib = makeFileLibrary(disk(), () => "0000000a");
    lib.subscribe((c) => changes.push(c));
    await lib.save(baseM, mp3);
    await lib.save({ ...baseM, title: "New Title" }, undefined);
    expect(changes).toEqual([{ id: ID_A, title: "My Recording", sameAudio: false }, { id: ID_A, title: "New Title", sameAudio: true }]);
    expect(await lib.get(ID_A)).toMatchObject({ title: "New Title", lines: baseM.lines, voiceId: "v1", editCount: 3, hasAudio: true });
  });
});

// ── C3: empty / whitespace title is refused ───────────────────────────────────

describe("#728 C3: empty or whitespace-only title is refused", () => {
  it("applyRename returns null for empty and whitespace-only input", () => {
    expect(applyRename(baseM, "", 3000)).toBeNull();
    expect(applyRename(baseM, "   ", 3000)).toBeNull();
  });

  it("the dialog shows a message and keeps the old title when the title is empty", () => {
    expect(detailSrc).toMatch(/if \(!renamed\) \{ setRenameMsg\("Title cannot be empty\."\); return; \}/);
  });
});

// ── C4: title capped at MAX_TITLE ─────────────────────────────────────────────

describe("#728 C4: title input stops at MAX_TITLE characters", () => {
  it("applyRename clips titles longer than MAX_TITLE and the input has maxLength={MAX_TITLE}", () => {
    expect(applyRename(baseM, "a".repeat(MAX_TITLE + 10), 3000)!.title).toHaveLength(MAX_TITLE);
    expect(detailSrc).toMatch(/maxLength=\{MAX_TITLE\}/);
  });
});

// ── C5: playback continues and now-playing title updates on rename ─────────────

describe("#728 C5: playback continues and now-playing title updates on rename", () => {
  it("a rename of the playing recording keeps the session and shows the new title", async () => {
    const { np, session, opens } = await playing(ID_A, [baseM]);
    onLibraryChange(renamed(baseM, "New Title"), np, noPlayAll);
    await tick();
    expect(np.state()).toMatchObject({ status: "playing", id: ID_A, title: "New Title" });
    expect(session.stops).toBe(0);
    expect(opens).toHaveLength(1);
  });

  it("a replaced recording still stops a single recording and rebuilds the Library loop (#237)", async () => {
    const one = await playing(ID_A, [baseM]);
    onLibraryChange({ id: ID_A, title: "My Recording", sameAudio: false }, one.np, noPlayAll);
    expect(one.np.state().status).toBe("idle");
    expect(one.session.stops).toBe(1);
    const all = await playing("all", [baseM, { id: ID_B, title: "B" }]);
    onLibraryChange(undefined, all.np, { reset() {}, jobFrom: (prev) => (expect(prev).toBe(ID_A), jobOf("all", [{ id: ID_B, title: "B" }])) });
    await tick();
    expect(all.opens).toHaveLength(2);
    expect(all.np.state()).toMatchObject({ status: "playing", itemId: ID_B });
  });
});

// ── C6: accessibility label and 44pt touch target ────────────────────────────

describe("#728 C6: pencil icon has 'Rename recording' label and ≥44pt touch target", () => {
  it("renameBtn is at least 44pt tall and wide", () => {
    const m = /renameBtn:\s*\{[^}]*minWidth:\s*(\d+)[^}]*minHeight:\s*(\d+)/.exec(detailSrc);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBeGreaterThanOrEqual(44);
    expect(Number(m![2])).toBeGreaterThanOrEqual(44);
  });
});

// ── PR 730 review findings, one regression test each ─────────────────────────

describe("#728 P1: a title-only marker must belong to its own save, not to whichever save notifies next", () => {
  it("a re-record queued before a rename stops playback; the rename that follows only retitles", async () => {
    const d = disk();
    const lib = makeFileLibrary(d, () => "0000000a");
    await lib.save(baseM, mp3);
    const { np, session, opens } = await playing(ID_A, [baseM]);
    const seen: string[] = [];
    lib.subscribe((c) => (onLibraryChange(c, np, noPlayAll), seen.push(`${np.state().status}:${session.stops}`)));
    // Both saves enter the store's queue before either writes: the recording first, the rename behind it.
    const record = lib.save({ ...baseM, updatedAt: 3000 }, { bytes: new Uint8Array([7]), mime: "audio/wav" });
    const rename = lib.save({ ...baseM, title: "New Title", updatedAt: 3001 }, undefined);
    await Promise.all([record, rename]);
    // The new recording's own notification stopped the old one; the rename found nothing playing.
    expect(seen).toEqual(["idle:1", "idle:1"]);
    expect(opens).toHaveLength(1);
    expect(await lib.get(ID_A)).toMatchObject({ title: "New Title", hasAudio: true });
  });

  it("a rename queued before a re-record keeps playing with the new title until the recording lands", async () => {
    const lib = makeFileLibrary(disk(), () => "0000000a");
    await lib.save(baseM, mp3);
    const { np, session } = await playing(ID_A, [baseM]);
    const seen: string[] = [];
    lib.subscribe((c) => (onLibraryChange(c, np, noPlayAll), seen.push(`${np.state().status}:${np.state().title}`)));
    await Promise.all([lib.save({ ...baseM, title: "New Title" }, undefined), lib.save({ ...baseM, title: "New Title" }, mp3)]);
    expect(seen).toEqual(["playing:New Title", "idle:"]);
    expect(session.stops).toBe(1);
  });

  it("a rename the device refuses notifies nobody and leaves nothing armed for the next change", async () => {
    const d = disk();
    const lib = makeFileLibrary(d, () => "0000000a");
    await lib.save(baseM, mp3);
    const { np, session } = await playing(ID_A, [baseM]);
    lib.subscribe((c) => onLibraryChange(c, np, noPlayAll));
    d.failNext = true;
    await expect(lib.save({ ...baseM, title: "New Title" }, undefined)).rejects.toThrow("disk full");
    expect(np.state()).toMatchObject({ status: "playing", title: "My Recording" });
    await lib.save({ ...baseM, title: "My Recording" }, mp3);
    expect(session.stops).toBe(1);
  });
});

describe("#728 P1: the Play all title must follow a rename of the audible item and survive status reports", () => {
  it("renaming the audible item retitles it at once and the next status report keeps the new title", async () => {
    const items = [{ id: ID_A, title: "A" }, { id: ID_B, title: "B" }];
    const { np, session, opens } = await playing("all", items);
    onLibraryChange(renamed(baseM, "Renamed A"), np, noPlayAll);
    expect(np.state()).toMatchObject({ status: "playing", title: "Renamed A", itemId: ID_A });
    session.onState({ playing: true, index: 0, ended: false, progress: 0.5 });
    expect(np.state().title).toBe("Renamed A");
    session.onState({ playing: true, index: 1, ended: false });
    expect(np.state()).toMatchObject({ title: "B", itemId: ID_B });
    expect(session.stops).toBe(0);
    expect(opens).toHaveLength(1);
  });

  it("renaming a queued item changes nothing now and shows the new title when it comes up", async () => {
    const { np, session } = await playing("all", [{ id: ID_A, title: "A" }, { id: ID_B, title: "B" }]);
    onLibraryChange({ id: ID_B, title: "Renamed B", sameAudio: true }, np, noPlayAll);
    expect(np.state().title).toBe("A");
    expect(session.titles).toEqual([]);
    session.onState({ playing: true, index: 1, ended: false });
    expect(np.state()).toMatchObject({ title: "Renamed B", itemId: ID_B });
    expect(np.atIndex(1)?.title).toBe("Renamed B");
  });
});

describe("#728 P1: the lock screen must show the new title", () => {
  it("the audible item's rename reaches the session's media metadata; another item's does not", async () => {
    const { np, session } = await playing("all", [{ id: ID_A, title: "A" }, { id: ID_B, title: "B" }]);
    onLibraryChange(renamed(baseM, "Renamed A"), np, noPlayAll);
    onLibraryChange({ id: ID_B, title: "Renamed B", sameAudio: true }, np, noPlayAll);
    expect(session.titles).toEqual(["Renamed A"]);
  });
});

describe("#728 P1: a Play all started after a rename must carry the new title", () => {
  it("a rename drops the copies made ahead, so the next start reads the renamed Library", async () => {
    const items = [{ id: ID_A, title: "A" }, { id: ID_B, title: "B" }];
    const pa = playAllOver(items);
    expect((await pa.prepare())!.at(0).title).toBe("A");
    items[0] = { id: ID_A, title: "Renamed A" };
    const { np } = await playing(ID_B, [items[1]]);
    onLibraryChange(renamed(baseM, "Renamed A"), np, pa);
    expect((await pa.prepare())!.at(0).title).toBe("Renamed A");
    expect(np.state().status).toBe("playing");
  });
});
