// AT-728: acceptance tests for "rename a recording from its screen."
//
// One test per acceptance criterion. All criteria are shipped (PR 730, merged 2026-12-14).
// Each test must pass on current main.
//
// C1: Tapping the pencil icon opens a rename dialog with the current title.
// C2: Save updates only title + updatedAt; script, voice, audio, editCount unchanged.
// C3: Empty / whitespace title is refused with a message; old title kept.
// C4: The input stops at MAX_TITLE characters.
// C5: Playback continues and the now-playing title updates on rename.
// C6: Pencil icon has accessibilityLabel "Rename recording" and ≥44pt touch target.
//
// Native player runtime tests live in native728-rename.test.ts (native project).
// These acceptance tests use pure-function and source-code assertions only.

import { describe, expect, it, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_TITLE, type Manifestation, applyRename } from "@/lib/library/model";

const root = fileURLToPath(new URL("..", import.meta.url));

// Fix 4: moved from module scope to beforeAll so an ENOENT surfaces as a named
// test failure rather than a module-load crash that kills every test in the file.
let detailSrc = "";
beforeAll(() => {
  detailSrc = readFileSync(join(root, "native/app/(tabs)/library/[id].tsx"), "utf8");
});

const base: Manifestation = {
  id: "00000000-0000-0000-0000-00000000000a",
  title: "Morning Gratitude", want: "gratitude", firstName: "Tim",
  lines: ["I am grateful", "I am joyful"], voiceId: "v1", voiceName: "Ash",
  hasAudio: true, createdAt: 1000, updatedAt: 2000, editCount: 2,
};

// ── C1: pencil icon opens rename dialog ──────────────────────────────────────

describe("AT-728-C1: tapping pencil opens rename dialog with current title", () => {
  it("the recording screen has a Rename button that sets renameText to the current title and opens a Modal", () => {
    // Fix 2: [^>]* (not [\s\S]*?) prevents the match from spanning element
    // boundaries — a label on a wrapper View + onPress on a child Pressable
    // would no longer satisfy this assertion.
    expect(detailSrc).toMatch(/accessibilityLabel="Rename recording"[^>]*onPress=/);
    expect(detailSrc).toMatch(/setRenameText\(m\.title\)/);
    expect(detailSrc).toMatch(/setRenameMsg\(""\)/);
    expect(detailSrc).toMatch(/setRenaming\(true\)/);
    expect(detailSrc).toMatch(/\{renaming \? \(\s*<Modal/);
  });
});

// ── C2: save updates only title + updatedAt ──────────────────────────────────

describe("AT-728-C2: save updates only title and updatedAt; script, voice, editCount unchanged", () => {
  it("applyRename produces a new manifestation with only title and updatedAt changed", () => {
    const next = applyRename(base, "  Evening Peace  ", 5000);
    expect(next).not.toBeNull();
    expect(next!.title).toBe("Evening Peace");
    expect(next!.updatedAt).toBe(5000);
    expect(next!.lines).toEqual(base.lines);
    expect(next!.voiceId).toBe(base.voiceId);
    expect(next!.voiceName).toBe(base.voiceName);
    expect(next!.hasAudio).toBe(true);
    expect(next!.editCount).toBe(base.editCount);
    expect(next!.want).toBe(base.want);
  });

  it("saveRename passes undefined as audio to library.save (no regeneration)", () => {
    // Fix 1: use "const saveRename" to find the function definition, not the
    // first occurrence which is a JSX prop reference (onPress={saveRename}).
    const saveRenameIdx = detailSrc.indexOf("const saveRename");
    expect(saveRenameIdx, "saveRename function not found").toBeGreaterThanOrEqual(0);
    const saveRenameSrc = detailSrc.slice(saveRenameIdx, saveRenameIdx + 2000);
    expect(saveRenameSrc).toMatch(/await library\.save\(next, undefined\)/);
  });
});

// ── C3: empty / whitespace title is refused ──────────────────────────────────

describe("AT-728-C3: empty or whitespace-only title is refused; old title stays", () => {
  it("applyRename returns null for empty string and whitespace-only input", () => {
    expect(applyRename(base, "", 3000)).toBeNull();
    expect(applyRename(base, "   ", 3000)).toBeNull();
    expect(applyRename(base, "\t\n", 3000)).toBeNull();
  });

  it("the UI shows 'Title cannot be empty.' when the rename result is null", () => {
    // Allow any statements inside the if block before setRenameMsg by using a
    // lazy [\s\S]{0,300} window so the regex tolerates added logging/state
    // resets without anchoring to the first statement in the block.
    expect(detailSrc).toMatch(
      /if\s*\(!renamed\)[\s\S]{0,300}setRenameMsg\(["']Title cannot be empty/
    );
  });
});

// ── C4: title capped at MAX_TITLE ────────────────────────────────────────────

describe("AT-728-C4: title input stops at MAX_TITLE characters", () => {
  it("applyRename clips titles longer than MAX_TITLE", () => {
    const long = "a".repeat(MAX_TITLE + 50);
    const next = applyRename(base, long, 3000);
    expect(next).not.toBeNull();
    expect(next!.title).toHaveLength(MAX_TITLE);
  });

  it("the rename TextInput has maxLength={MAX_TITLE}", () => {
    // Fix 5: test each attribute independently (order-agnostic) so alphabetical
    // JSX attribute sorting does not cause a false failure.
    expect(detailSrc).toMatch(
      /onChangeText=\{setRenameText\}[^>]*maxLength=\{MAX_TITLE\}|maxLength=\{MAX_TITLE\}[^>]*onChangeText=\{setRenameText\}/
    );
  });
});

// ── C5: playback continues and now-playing title updates ─────────────────────

describe("AT-728-C5: playback continues and now-playing title updates on rename", () => {
  // Fix 4: moved from describe-body scope (collection time) to beforeAll
  // (execution time) so an ENOENT surfaces as a named beforeAll failure.
  let changeSrc = "";
  let coreSrc = "";
  beforeAll(() => {
    changeSrc = readFileSync(join(root, "native/src/player/libraryChange.ts"), "utf8");
    coreSrc = readFileSync(join(root, "native/src/seams/libraryCore.ts"), "utf8");
  });

  it("pa.reset() runs before the sameAudio early-return guard", () => {
    // Fix: narrow to the onLibraryChange function body so a pa.reset() in a
    // helper defined textually before the function doesn't produce a false pass.
    const fnIdx = changeSrc.indexOf("export function onLibraryChange");
    expect(fnIdx, "onLibraryChange function not found").toBeGreaterThanOrEqual(0);
    const fnBody = changeSrc.slice(fnIdx);
    const resetIdx = fnBody.indexOf("pa.reset()");
    const guardIdx = fnBody.indexOf("if (change?.sameAudio)");
    expect(resetIdx, "pa.reset() not found in onLibraryChange").toBeGreaterThanOrEqual(0);
    expect(guardIdx, "sameAudio guard not found in onLibraryChange").toBeGreaterThanOrEqual(0);
    expect(resetIdx).toBeLessThan(guardIdx);
  });

  it("onLibraryChange calls setItemTitle (not stop) when sameAudio is true", () => {
    // Split into two assertions: guard exists AND setItemTitle is called within
    // a 300-char window after it. This allows extra statements in the block
    // (logging, state resets) without anchoring to zero statements before return.
    const guardStart = changeSrc.indexOf("if (change?.sameAudio)");
    expect(guardStart, "sameAudio guard not found in changeSrc").toBeGreaterThanOrEqual(0);
    const guardWindow = changeSrc.slice(guardStart, guardStart + 300);
    expect(guardWindow).toMatch(/np\.setItemTitle\(change\.id,\s*change\.title\)/);
  });

  it("the library store compares audio names to decide sameAudio", () => {
    expect(coreSrc).toMatch(/sameAudio:\s*names\[m\.id\]\s*===\s*old/);
  });
});

// ── C6: accessibility label and 44pt touch target ────────────────────────────

describe("AT-728-C6: pencil icon has 'Rename recording' label and ≥44pt touch target", () => {
  it("the pencil button has accessibilityLabel 'Rename recording'", () => {
    expect(detailSrc).toMatch(/accessibilityLabel="Rename recording"/);
  });

  it("renameBtn style has minWidth and minHeight of at least 44", () => {
    // Fix 6: use indexOf + window slice instead of [^}]* so nested style
    // objects (e.g. shadowOffset, transform) don't cause the regex to stop
    // before minWidth / minHeight are reached.
    const renameBtnIdx = detailSrc.indexOf("renameBtn:");
    expect(renameBtnIdx, "renameBtn style not found").toBeGreaterThanOrEqual(0);
    const renameBtnWindow = detailSrc.slice(renameBtnIdx, renameBtnIdx + 300);
    const widthM  = /minWidth:\s*(\d+)/.exec(renameBtnWindow);
    const heightM = /minHeight:\s*(\d+)/.exec(renameBtnWindow);
    expect(widthM).not.toBeNull();
    expect(heightM).not.toBeNull();
    expect(Number(widthM![1])).toBeGreaterThanOrEqual(44);
    expect(Number(heightM![1])).toBeGreaterThanOrEqual(44);
  });
});
