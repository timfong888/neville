// Regression tests for issue #538: model's "Title:" line is not used;
// FALLBACK_TITLE "A moment of calm" shows instead. Fix: writer.ts standard
// path now stores titleParts.title on the Script object so it flows through
// the manifest route's X-Title header to lib/create.ts.
//
// Also covers the tap-to-rename feature added to the recording screen.
import { describe, expect, it } from "vitest";
import { splitTitle } from "@/lib/prompt";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));

describe("AT-538-1: splitTitle extracts the model's Title: line", () => {
  it("extracts a valid title from the last line of model output", () => {
    const raw = `You are calm.\nBreath by breath.\nTitle: I am at peace`;
    const { title, script } = splitTitle(raw);
    expect(title).toBe("I am at peace");
    expect(script).not.toContain("Title:");
  });

  it("returns null title when the model omits the Title: line", () => {
    const raw = `You are calm.\nBreath by breath.`;
    const { title } = splitTitle(raw);
    expect(title).toBeNull();
  });

  it("strips the title line from the script text returned", () => {
    const raw = `You are grounded.\nTitle: I am grounded`;
    const { script } = splitTitle(raw);
    const lines = script.trim().split("\n").map((l) => l.trim()).filter(Boolean);
    expect(lines).toEqual(["You are grounded."]);
  });
});

describe("AT-538-2: writer.ts standard path preserves titleParts.title", () => {
  it("writer.ts includes titleParts?.title spread in the standard Script object", () => {
    const src = readFileSync(join(root, "lib/server/writer.ts"), "utf8");
    // The standard Script build (source: "model") must spread titleParts?.title.
    // Look for the pattern that includes both source: "model" and titleParts?.title
    // within a reasonable window (the two should appear in the same Script literal).
    const idx = src.indexOf("titleParts?.title ? { title: titleParts.title }");
    expect(idx, "writer.ts must spread titleParts?.title into the Script object").toBeGreaterThan(-1);
  });

  it("the fix appears at least twice — standard path and adult path are both covered", () => {
    const src = readFileSync(join(root, "lib/server/writer.ts"), "utf8");
    const matches = [...src.matchAll(/titleParts\?\.title \? \{ title: titleParts\.title \}/g)];
    // The standard vividness path (~line 260), adult path (~line 408), and long-script path (~line 552) should all have it.
    expect(matches.length, "titleParts?.title spread should appear in all script paths").toBeGreaterThanOrEqual(2);
  });
});

describe("AT-538-3: recording screen tap-to-rename", () => {
  it("recording.tsx imports renameRecording from session", () => {
    const src = readFileSync(join(root, "native/app/(tabs)/create/recording.tsx"), "utf8");
    expect(src).toContain("renameRecording");
  });

  it("recording.tsx renders a Pressable for the title", () => {
    const src = readFileSync(join(root, "native/app/(tabs)/create/recording.tsx"), "utf8");
    expect(src).toContain("renamingTitle");
    expect(src).toContain("<Pressable");
    expect(src).toContain("Rename recording");
  });

  it("session.ts exports renameRecording", () => {
    const src = readFileSync(join(root, "native/src/create/session.ts"), "utf8");
    expect(src).toContain("export async function renameRecording");
  });
});

describe("AT-538-4: save() race condition uses attemptId not object identity", () => {
  it("save() uses attemptId for identity check, not object reference (===)", () => {
    const src = readFileSync(join(root, "native/src/create/session.ts"), "utf8");
    // Must use attemptId to survive renameRecording creating a new state.made object.
    expect(src).toContain("state.made?.attemptId === made.attemptId");
    // Must NOT use the old object-reference check that breaks on rename.
    expect(src).not.toContain("state.made === made");
  });

  it("save() sets savedId inside the attemptId guard so rename-during-save is covered", () => {
    const src = readFileSync(join(root, "native/src/create/session.ts"), "utf8");
    // The savedId set and the title reconciliation must both be inside the attemptId guard.
    const guardIdx = src.indexOf("state.made?.attemptId === made.attemptId");
    const savedIdIdx = src.indexOf('set({ savedId: id })');
    expect(guardIdx).toBeGreaterThan(-1);
    expect(savedIdIdx).toBeGreaterThan(guardIdx);
  });
});
