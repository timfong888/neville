// N645: Free library plays at once — a fresh account with zero credits plays any
// pre-built library recording. The play path must NEVER check credits or entitlement.
//
// Two-layer enforcement:
//
//   Layer 1 — unit tests (this describe block):
//     isLibraryPlayAllowed() must return true for every credit state.
//     If this fails, the helper itself was broken.
//
//   Layer 2 — structural guard (second describe block below):
//     The play() handler in [id].tsx is scanned at test-time to ensure it contains
//     no direct credit/entitlement check beyond the isLibraryPlayAllowed() gate.
//     If someone adds `if (credits?.balance === 0) return` INSIDE play() after the
//     gate, the unit tests would still pass — but the structural guard catches it.
//
// Without the invariant function: this file cannot import isLibraryPlayAllowed.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { isLibraryPlayAllowed } from "@/lib/paywall";
import type { CreditsResponse } from "@/lib/api/client";

const freeZero = (): CreditsResponse => ({
  balance: 0,
  unlimited: false,
  paywallEnabled: true,
  signInRequired: false,
  packs: [],
  madeCount: 0,
  hasPurchased: false,
});

describe("N645: library play is never credit-gated", () => {
  it("N645-1: fresh account, zero credits — play is allowed", () => {
    expect(isLibraryPlayAllowed(freeZero())).toBe(true);
  });

  it("N645-2: null credits (still loading) — play is allowed", () => {
    expect(isLibraryPlayAllowed(null)).toBe(true);
  });

  it("N645-3: paywall on, zero balance — play is still allowed", () => {
    expect(isLibraryPlayAllowed({ ...freeZero(), paywallEnabled: true, balance: 0 })).toBe(true);
  });

  it("N645-4: paywall off — play is allowed", () => {
    expect(isLibraryPlayAllowed({ ...freeZero(), paywallEnabled: false })).toBe(true);
  });

  it("N645-5: unlimited tester — play is allowed", () => {
    expect(isLibraryPlayAllowed({ ...freeZero(), unlimited: true })).toBe(true);
  });

  it("N645-6: paid user with 5 credits — play is allowed", () => {
    expect(isLibraryPlayAllowed({ ...freeZero(), balance: 5, hasPurchased: true })).toBe(true);
  });
});

// ─── Structural guard ─────────────────────────────────────────────────────────
//
// This describe block scans the actual play() source in [id].tsx and asserts no
// direct credit/entitlement pattern exists inside the handler body.  Adding any
// such pattern — even after the isLibraryPlayAllowed gate — causes these tests to
// fail, satisfying the N645 "regression test fails if the play path checks credits"
// criterion regardless of what isLibraryPlayAllowed() itself returns.

const idTsx = readFileSync(
  join(fileURLToPath(new URL("..", import.meta.url)), "native/app/(tabs)/library/[id].tsx"),
  "utf8",
);

/** Extract the body of `const play = () => {` from the component source. */
function extractPlayBody(source: string): string {
  const marker = "const play = () => {";
  const start = source.indexOf(marker);
  if (start < 0) throw new Error("[id].tsx: `const play = () => {` not found — update this test if the handler was renamed");
  let depth = 0;
  let i = start + marker.length - 1; // position of the opening `{`
  while (i < source.length) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
    i++;
  }
  throw new Error("[id].tsx: play() body has unbalanced braces");
}

const playBody = extractPlayBody(idTsx);

describe("N645: play() structural guard — no direct credit check inside the handler", () => {
  it("play() body was extracted and reaches nowPlaying.play", () => {
    expect(playBody).toContain("nowPlaying.play(");
  });

  it("play() opens with the isLibraryPlayAllowed gate", () => {
    expect(
      /if\s*\(\s*!isLibraryPlayAllowed\(/.test(playBody),
      "play() must start with `if (!isLibraryPlayAllowed(credits)) return`",
    ).toBe(true);
  });

  it("play() contains no direct credits.balance check", () => {
    expect(playBody).not.toMatch(/credits\??\.\s*balance/);
  });

  it("play() contains no direct credits.paywallEnabled check", () => {
    expect(playBody).not.toMatch(/credits\??\.\s*paywallEnabled/);
  });

  it("play() contains no direct credits.hasPurchased check", () => {
    expect(playBody).not.toMatch(/credits\??\.\s*hasPurchased/);
  });

  it("play() contains no direct credits.unlimited check", () => {
    expect(playBody).not.toMatch(/credits\??\.\s*unlimited/);
  });

  it("play() contains no shouldShowPaywall call", () => {
    expect(playBody).not.toMatch(/shouldShowPaywall\s*\(/);
  });

  it("play() contains no isEditScriptGated call", () => {
    expect(playBody).not.toMatch(/isEditScriptGated\s*\(/);
  });
});
