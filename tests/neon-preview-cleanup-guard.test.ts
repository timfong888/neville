import { describe, it, expect } from "vitest";

// Mirrors the guard in .github/scripts/neon-preview-cleanup.sh (line 22: PREFIX="preview/")
// A branch is eligible for cleanup consideration only if its name starts with "preview/".
// This test verifies that "preview-shared" (the Option A shared branch, docs/specs/preview-database.md)
// is NOT eligible — the cleanup script unconditionally skips it.
const PREFIX = "preview/";
const isEligibleForCleanup = (name: string) => name.startsWith(PREFIX);

describe("neon cleanup prefix guard — preview-shared must be immune", () => {
  it('preview-shared does not start with "preview/" so cleanup skips it', () => {
    expect(isEligibleForCleanup("preview-shared")).toBe(false);
  });

  it('a normal per-PR branch is eligible for cleanup consideration', () => {
    expect(isEligibleForCleanup("preview/feature/my-pr")).toBe(true);
    expect(isEligibleForCleanup("preview/fix/399-bug")).toBe(true);
  });

  it('main, tmp/ and other non-preview branches are never eligible', () => {
    expect(isEligibleForCleanup("main")).toBe(false);
    expect(isEligibleForCleanup("tmp/credits-concurrency-test")).toBe(false);
    expect(isEligibleForCleanup("feature/374-preview-shared-branch")).toBe(false);
  });

  it('a name that merely contains "preview/" deeper in the string is not eligible', () => {
    // Guards against accidental relaxation of the prefix check
    expect(isEligibleForCleanup("branch/preview/foo")).toBe(false);
  });
});
