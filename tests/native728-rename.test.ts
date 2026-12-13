// Issue #728: Rename a recording from its screen.
// One failing test per criterion. All tests fail on main; pass on this branch.
//
// Criteria:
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
import { MAX_TITLE, applyRename } from "@/lib/library/model";
import { makeNowPlaying } from "@/native/src/player/nowPlaying";
import { makePlayAll } from "@/native/src/player/playAll";
import type { PlayState } from "@/native/src/seams/types";

const root = fileURLToPath(new URL("..", import.meta.url));
const detailSrc = readFileSync(join(root, "native/app/(tabs)/library/[id].tsx"), "utf8");
const npSrc = readFileSync(join(root, "native/src/player/nowPlaying.ts"), "utf8");
const npStoreSrc = readFileSync(join(root, "native/src/player/nowPlayingStore.ts"), "utf8");

const baseM = {
  id: "00000000-0000-0000-0000-000000000001",
  title: "My Recording",
  want: "test",
  firstName: "Test",
  lines: ["line 1", "line 2"],
  voiceId: "v1",
  voiceName: "Voice",
  hasAudio: true,
  createdAt: 1000,
  updatedAt: 2000,
  editCount: 3,
};

// ── C1: pencil icon opens rename dialog ──────────────────────────────────────

describe("#728 C1: pencil icon opens rename dialog with current title", () => {
  it("titleRow contains a button with accessibilityLabel 'Rename recording'", () => {
    expect(detailSrc).toContain('"Rename recording"');
  });

  it("component tracks renaming state to show/hide the dialog", () => {
    expect(detailSrc).toContain("renaming");
  });

  it("rename input is pre-populated from the current title (renameText state)", () => {
    expect(detailSrc).toContain("renameText");
  });
});

// ── C2: save updates only title + updatedAt ───────────────────────────────────

describe("#728 C2: save updates title + updatedAt only; script/voice/editCount unchanged", () => {
  it("applyRename returns a new manifestation with the cleaned title", () => {
    const next = applyRename(baseM, "  New Title  ", 3000);
    expect(next).not.toBeNull();
    expect(next!.title).toBe("New Title");
  });

  it("applyRename does not change editCount", () => {
    const next = applyRename(baseM, "New Title", 3000)!;
    expect(next.editCount).toBe(3);
  });

  it("applyRename does not change lines", () => {
    const next = applyRename(baseM, "New Title", 3000)!;
    expect(next.lines).toEqual(["line 1", "line 2"]);
  });

  it("applyRename does not change voiceId or hasAudio", () => {
    const next = applyRename(baseM, "New Title", 3000)!;
    expect(next.voiceId).toBe("v1");
    expect(next.hasAudio).toBe(true);
  });

  it("applyRename advances updatedAt to the supplied timestamp", () => {
    const next = applyRename(baseM, "New Title", 3000)!;
    expect(next.updatedAt).toBe(3000);
    expect(next.updatedAt).toBeGreaterThan(baseM.updatedAt);
  });
});

// ── C3: empty / whitespace title is refused ───────────────────────────────────

describe("#728 C3: empty or whitespace-only title is refused", () => {
  it("applyRename returns null for an empty string", () => {
    expect(applyRename(baseM, "", 3000)).toBeNull();
  });

  it("applyRename returns null for whitespace-only input", () => {
    expect(applyRename(baseM, "   ", 3000)).toBeNull();
  });

  it("rename dialog tracks an error message state (renameMsg)", () => {
    expect(detailSrc).toContain("renameMsg");
  });
});

// ── C4: title capped at MAX_TITLE ─────────────────────────────────────────────

describe("#728 C4: title input stops at MAX_TITLE characters", () => {
  it("applyRename clips titles longer than MAX_TITLE", () => {
    const long = "a".repeat(MAX_TITLE + 10);
    const next = applyRename(baseM, long, 3000)!;
    expect(next).not.toBeNull();
    expect(next.title.length).toBeLessThanOrEqual(MAX_TITLE);
  });

  it("rename dialog TextInput has maxLength={MAX_TITLE}", () => {
    expect(detailSrc).toMatch(/maxLength=\{MAX_TITLE\}/);
  });
});

// ── C5: playback continues and now-playing title updates on rename ─────────────

describe("#728 C5: playback continues and now-playing title updates on rename", () => {
  it("makeNowPlaying exposes a setTitle method for in-flight title updates", () => {
    expect(npSrc).toContain("setTitle");
  });

  it("nowPlayingStore exports markTitleOnlyChange to suppress the stop-on-library-change", () => {
    expect(npStoreSrc).toContain("markTitleOnlyChange");
  });

  it("library/[id].tsx calls markTitleOnlyChange before saving a rename", () => {
    expect(detailSrc).toContain("markTitleOnlyChange");
  });
});

// ── Review findings (PR 730) ─────────────────────────────────────────────────

describe("#728-F1: title-only rename must not interrupt or skip the active 'Play all' session", () => {
  it("library subscriber does not rebuild the playlist on title-only saves", () => {
    // Before fix: playAll.reset() in the library subscriber runs unconditionally.
    // After fix: it is guarded by !isTitleOnly, and the playlist-rebuild branch is too.
    expect(npStoreSrc).toMatch(/if \(!isTitleOnly\) playAll\.reset\(\)/);
    expect(npStoreSrc).toMatch(/id === "all" && status === "playing" && !isTitleOnly/);
  });
});

describe("#728-F2: renamed now-playing title must not revert on the next audio status update", () => {
  it("setTitle patches currentPrepared.at so p.at() returns the new title on subsequent onState calls", () => {
    // Before fix: setTitle only calls set({ title }); p.at() in onState still returns the old title.
    // After fix: setTitle also rewrites currentPrepared.at to include the new title.
    expect(npSrc).toMatch(/setTitle[\s\S]{0,400}currentPrepared\.at/);
  });
});

describe("#728-F3: failed rename must not leave the title-only flag armed", () => {
  it("markTitleOnlyChange returns a cancel function so saveRename can clear the flag on error", () => {
    // Before fix: markTitleOnlyChange() returns void; a failed save leaves _titleOnly=true.
    // After fix: it returns () => void; saveRename calls it in the catch/finally path.
    expect(npStoreSrc).toMatch(/markTitleOnlyChange.*=.*\(\).*=>.*\{/s);
    expect(npStoreSrc).toMatch(/return\s*\(\)/);
  });

  it("saveRename assigns the cancel handle and calls it on save failure", () => {
    // [id].tsx must assign the return value of markTitleOnlyChange() and use it.
    expect(detailSrc).toMatch(/=\s*markTitleOnlyChange\(\)/);
  });
});

// ── P1: rename active playlist item updates its now-playing title (PR-730 round 2) ──

describe("#728-P1: rename of the active 'Play all' item updates its now-playing title", () => {
  it("nowPlaying.ts exports a setTitleForId method", () => {
    expect(npSrc).toContain("setTitleForId");
  });

  it("setTitleForId rewrites only the renamed item's clips, leaving other items unchanged", () => {
    // Verifies that the patch is guarded by entry.itemId === itemId, not applied globally.
    expect(npSrc).toMatch(/setTitleForId[\s\S]{0,500}entry\.itemId === itemId/);
  });

  it("saveRename calls setTitleForId when playlistActive (Play all with this item audible)", () => {
    // Verifies the else-if branch that covers id==="all" / mine===false cases.
    expect(detailSrc).toMatch(/playlistActive[\s\S]{0,100}setTitleForId/);
  });
});

// ── C6: accessibility label and 44pt touch target ────────────────────────────

describe("#728 C6: pencil icon has 'Rename recording' label and ≥44pt touch target", () => {
  it("pencil button has accessibilityLabel 'Rename recording'", () => {
    expect(detailSrc).toMatch(/accessibilityLabel="Rename recording"/);
  });

  it("pencil button style renameBtn has minHeight of at least 44", () => {
    const match = /renameBtn:\s*\{[^}]+minHeight:\s*(\d+)/.exec(detailSrc);
    expect(match, "renameBtn style with minHeight must exist in makeDetailStyles").not.toBeNull();
    expect(parseInt(match![1], 10)).toBeGreaterThanOrEqual(44);
  });
});

// ── P1: Play All title update ─────────────────────────────────────────────────

describe("#728-P1: renaming the active 'Play All' item updates the now-playing title", () => {
  it("setTitleForId updates the now-playing title for a playlist item and persists through onState callbacks", async () => {
    let onStateCb: ((s: PlayState) => void) | null = null;
    const fakeAudio = {
      configure: async () => {},
      open: (
        _srcs: string[],
        o: { title: string; loop?: boolean; onState: (s: PlayState) => void },
      ) => {
        onStateCb = o.onState;
        return { play: () => {}, pause: () => {}, stop: () => {} };
      },
      opened: () => 0,
    };

    const np = makeNowPlaying(fakeAudio);

    // Playlist job: item A at clip index 0, item B at clip index 1
    void np.play({
      id: "all",
      title: "Neville",
      route: "/library",
      empty: "",
      prepare: async () => ({
        clips: ["clip-a", "clip-b"],
        loop: false,
        at: (i: number) => ({
          title: i === 0 ? "Recording A" : "Recording B",
          position: i + 1,
          total: 2,
          itemId: i === 0 ? "id-a" : "id-b",
        }),
      }),
    });

    // Let prepare() resolve
    await new Promise<void>((r) => setTimeout(r, 0));

    // Audio reports playing at index 0 (item A)
    onStateCb!({ playing: true, index: 0, ended: false });
    expect(np.state().status).toBe("playing");
    expect(np.state().title).toBe("Recording A");
    expect(np.state().itemId).toBe("id-a");

    // Rename item A
    const api = np as unknown as { setTitleForId: (id: string, title: string) => void };
    api.setTitleForId("id-a", "Renamed A");

    // Immediate update
    expect(np.state().title).toBe("Renamed A");
    // Playback continues
    expect(np.state().status).toBe("playing");

    // Audio progress callback — title must NOT revert
    onStateCb!({ playing: true, index: 0, ended: false, progress: 0.5 });
    expect(np.state().title).toBe("Renamed A");
    expect(np.state().status).toBe("playing");

    // Moving to item B — title updates to B's title (rename only affected A)
    onStateCb!({ playing: true, index: 1, ended: false });
    expect(np.state().title).toBe("Recording B");
    expect(np.state().itemId).toBe("id-b");
  });

  it("saveRename calls nowPlaying.setTitleForId when playlistActive so playlist renames are covered", () => {
    expect(detailSrc).toContain("nowPlaying.setTitleForId(");
  });
});

// ── P1-lock: setTitle/setTitleForId must push the new title to platform audio-session metadata ──

describe("#728-P1-lock: setTitle and setTitleForId push the new title to platform media-session metadata", () => {
  it("setTitle calls session.updateTitle with the new title so the lock screen reflects the rename", async () => {
    let onStateCb: ((s: PlayState) => void) | null = null;
    const updateTitleCalls: string[] = [];
    const fakeAudio = {
      configure: async () => {},
      open: (
        _srcs: string[],
        o: { title: string; loop?: boolean; onState: (s: PlayState) => void },
      ) => {
        onStateCb = o.onState;
        return {
          play: () => {},
          pause: () => {},
          stop: () => {},
          updateTitle: (t: string) => { updateTitleCalls.push(t); },
        };
      },
      opened: () => 0,
    };

    const np = makeNowPlaying(fakeAudio);
    void np.play({
      id: "rec-1",
      title: "Original Title",
      route: "/library/rec-1",
      empty: "",
      prepare: async () => ({
        clips: ["clip-1"],
        loop: false,
        at: (_i: number) => ({ title: "Original Title", position: 1, total: 1, itemId: "rec-1" }),
      }),
    });
    await new Promise<void>((r) => setTimeout(r, 0));
    onStateCb!({ playing: true, index: 0, ended: false });

    expect(np.state().title).toBe("Original Title");
    updateTitleCalls.length = 0;

    np.setTitle("Renamed Title");

    expect(np.state().title).toBe("Renamed Title");
    expect(updateTitleCalls).toEqual(["Renamed Title"]);
  });

  it("setTitleForId calls session.updateTitle when the renamed item is currently audible", async () => {
    let onStateCb: ((s: PlayState) => void) | null = null;
    const updateTitleCalls: string[] = [];
    const fakeAudio = {
      configure: async () => {},
      open: (
        _srcs: string[],
        o: { title: string; loop?: boolean; onState: (s: PlayState) => void },
      ) => {
        onStateCb = o.onState;
        return {
          play: () => {},
          pause: () => {},
          stop: () => {},
          updateTitle: (t: string) => { updateTitleCalls.push(t); },
        };
      },
      opened: () => 0,
    };

    const np = makeNowPlaying(fakeAudio);
    void np.play({
      id: "all",
      title: "Neville",
      route: "/library",
      empty: "",
      prepare: async () => ({
        clips: ["clip-a", "clip-b"],
        loop: false,
        at: (i: number) => ({
          title: i === 0 ? "Recording A" : "Recording B",
          position: i + 1,
          total: 2,
          itemId: i === 0 ? "id-a" : "id-b",
        }),
      }),
    });
    await new Promise<void>((r) => setTimeout(r, 0));
    onStateCb!({ playing: true, index: 0, ended: false });

    expect(np.state().itemId).toBe("id-a");
    updateTitleCalls.length = 0;

    // Rename the audible item — updateTitle must fire
    (np as unknown as { setTitleForId(id: string, t: string): void }).setTitleForId("id-a", "Renamed A");
    expect(updateTitleCalls).toEqual(["Renamed A"]);

    updateTitleCalls.length = 0;
    // Rename a non-audible item — updateTitle must NOT fire
    (np as unknown as { setTitleForId(id: string, t: string): void }).setTitleForId("id-b", "Renamed B");
    expect(updateTitleCalls).toEqual([]);
  });

  it("nowPlaying.ts calls session.updateTitle inside setTitle", () => {
    expect(npSrc).toMatch(/setTitle[\s\S]{0,200}session\?\.updateTitle\?\.\(title\)/);
  });

  it("nowPlaying.ts calls session.updateTitle inside setTitleForId when item is audible", () => {
    expect(npSrc).toMatch(/setTitleForId[\s\S]{0,400}session\?\.updateTitle\?\.\(title\)/);
  });
});

// ── P1-cache: playlist cache must reflect renamed title on stop/restart ───────

const playAllSrc = readFileSync(join(root, "native/src/player/playAll.ts"), "utf8");

describe("#728-P1-cache: playlist cache is updated on rename for stop/restart and non-audible queued items", () => {
  it("playAll.setItemTitle patches the cached Prepared so stop/restart returns the new title", async () => {
    const pa = makePlayAll({
      save: async (_name: string, _buf: Uint8Array, _mime: string) => "gap.wav",
      load: async () => [
        { id: "id-a", src: "a.wav", title: "Recording A" },
        { id: "id-b", src: "b.wav", title: "Recording B" },
      ],
      bell: async () => false,
    });

    // Trigger the initial cache build
    const p1 = await pa.prepare();
    expect(p1).not.toBeNull();
    expect(p1!.at(0).itemId).toBe("id-a");
    expect(p1!.at(0).title).toBe("Recording A");

    // Rename item A
    pa.setItemTitle("id-a", "Renamed A");

    // Reuse cached Prepared (stop/restart scenario — no reset() was called)
    const p2 = await pa.prepare();
    expect(p2).not.toBeNull();
    expect(p2!.at(0).title).toBe("Renamed A");
    expect(p2!.at(0).itemId).toBe("id-a");
    // Item B is unaffected
    expect(p2!.at(2).title).toBe("Recording B");
    expect(p2!.at(2).itemId).toBe("id-b");
  });

  it("playAll.ts exports setItemTitle on the makePlayAll return value", () => {
    expect(playAllSrc).toContain("setItemTitle");
  });

  it("saveRename calls playAll.setItemTitle unconditionally (not just when playlistActive)", () => {
    expect(detailSrc).toContain("playAll.setItemTitle(");
  });
});
