// AT-728: acceptance tests for "rename a recording from its screen."
//
// C2: Save updates only title + updatedAt; script, voice, audio, editCount unchanged.
// C3: Empty / whitespace title is refused; old title kept.
// C4: The input stops at MAX_TITLE characters.
// C5: Playback continues and the now-playing title updates on rename.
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
    const saveRenameSrc = detailSrc.slice(saveRenameIdx);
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
});

// ── C4: title capped at MAX_TITLE ────────────────────────────────────────────

describe("AT-728-C4: title input stops at MAX_TITLE characters", () => {
  it("applyRename clips titles longer than MAX_TITLE", () => {
    // applyRename clips as a server-side safety net even though the UI also
    // enforces maxLength={MAX_TITLE}. Both layers are intentional (C4 dual-enforcement).
    const long = "a".repeat(MAX_TITLE + 50);
    const next = applyRename(base, long, 3000);
    expect(next).not.toBeNull();
    expect(next!.title).toHaveLength(MAX_TITLE);
  });

});

// ── C5: playback continues and now-playing title updates ─────────────────────

describe("AT-728-C5: playback continues and now-playing title updates on rename", () => {
  let changeSrc = "";
  let coreSrc = "";
  // fnBody is bounded to onLibraryChange only so symbols in later exports
  // don't produce false passes or failures on the ordering check.
  let fnBody = "";
  beforeAll(() => {
    changeSrc = readFileSync(join(root, "native/src/player/libraryChange.ts"), "utf8");
    coreSrc = readFileSync(join(root, "native/src/seams/libraryCore.ts"), "utf8");
    const fnIdx = changeSrc.indexOf("export function onLibraryChange");
    expect(fnIdx, "onLibraryChange function not found").toBeGreaterThanOrEqual(0);
    const fnEnd = changeSrc.indexOf("\nexport ", fnIdx + 1);
    fnBody = changeSrc.slice(fnIdx, fnEnd === -1 ? undefined : fnEnd);
  });

  it("pa.reset() runs before the sameAudio early-return guard", () => {
    const resetIdx = fnBody.indexOf("pa.reset()");
    const guardIdx = fnBody.indexOf("if (change?.sameAudio)");
    expect(resetIdx, "pa.reset() not found in onLibraryChange").toBeGreaterThanOrEqual(0);
    expect(guardIdx, "sameAudio guard not found in onLibraryChange").toBeGreaterThanOrEqual(0);
    expect(resetIdx).toBeLessThan(guardIdx);
  });

  it("onLibraryChange calls setItemTitle (not stop) when sameAudio is true", () => {
    // Use fnBody (not changeSrc) so a helper defined earlier in the file
    // cannot anchor the window to the wrong location.
    const guardStart = fnBody.indexOf("if (change?.sameAudio)");
    expect(guardStart, "sameAudio guard not found in onLibraryChange").toBeGreaterThanOrEqual(0);
    const guardWindow = fnBody.slice(guardStart, guardStart + 300);
    expect(guardWindow).toMatch(/np\.setItemTitle\(change\.id,\s*change\.title\)/);
  });

  it("the library store compares audio names to decide sameAudio", () => {
    expect(coreSrc).toMatch(/sameAudio:\s*names\[m\.id\]\s*===\s*old/);
  });
});

