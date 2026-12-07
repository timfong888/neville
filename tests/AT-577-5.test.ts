// AT-577-5: User-facing strings contain no "credit" — only "recording".
// Checks user-visible Text and accessibilityLabel strings in key UI files.
//
// Without the fix these strings say "credit" or "credits" in user-visible contexts.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";

const root = path.resolve(__dirname, "..");

// Strip block and JSX comments before searching for user-visible strings.
function stripComments(src: string): string {
  let s = src.replace(/\/\*[\s\S]*?\*\//g, ""); // block and JSX comments
  s = s.replace(/\/\/[^\n]*/g, "");              // line comments
  return s;
}

/** Find user-facing strings: values of string props and Text children in a source file. */
function userFacingCredit(filePath: string): string[] {
  const src = stripComments(readFileSync(filePath, "utf8"));
  const hits: string[] = [];
  // Match double-quoted and single-quoted strings (not apostrophes inside words) and template literals
  const re = /(?:"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'|`([^`\\]*(?:\\.[^`\\]*)*)`)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    const s = m[1] ?? m[2] ?? m[3] ?? "";
    // Only keep non-trivial visible strings
    if (s.length <= 3) continue;
    // Skip TypeScript types, imports, identifiers, and template expressions
    if (/^\$\{/.test(s)) continue;
    if (/\bcredit\b/i.test(s)) hits.push(s.slice(0, 120));
  }
  return hits;
}

describe("AT-577-5: no 'credit' in user-facing strings", () => {
  it("AT-1: lib/paywall.ts has no user-visible 'credit' strings", () => {
    expect(userFacingCredit(path.join(root, "lib/paywall.ts"))).toEqual([]);
  });

  it("AT-2: PaywallSheet user-visible strings say 'recording' not 'credit'", () => {
    expect(userFacingCredit(path.join(root, "native/src/paywall/PaywallSheet.tsx"))).toEqual([]);
  });

  it("AT-3: create/index.tsx user-visible strings say 'recording' not 'credit'", () => {
    expect(userFacingCredit(path.join(root, "native/app/(tabs)/create/index.tsx"))).toEqual([]);
  });

  it("AT-4: account.tsx user-visible strings say 'recording' not 'credit'", () => {
    expect(userFacingCredit(path.join(root, "native/app/(tabs)/account.tsx"))).toEqual([]);
  });

  it("AT-5: library/[id].tsx user-visible strings say 'recording' not 'credit'", () => {
    expect(userFacingCredit(path.join(root, "native/app/(tabs)/library/[id].tsx"))).toEqual([]);
  });

  it("AT-6: lib/server/paywall.ts user-visible strings say 'recording balance was restored' not 'credit'", () => {
    expect(userFacingCredit(path.join(root, "lib/server/paywall.ts"))).toEqual([]);
  });

  it("AT-7: GeneratingScreen.tsx user-visible strings say 'recording balance was restored' not 'credit'", () => {
    expect(userFacingCredit(path.join(root, "native/src/create/GeneratingScreen.tsx"))).toEqual([]);
  });

  it("AT-8: session.ts user-visible strings say 'recording' not 'credit'", () => {
    expect(userFacingCredit(path.join(root, "native/src/create/session.ts"))).toEqual([]);
  });

  it("AT-9: purchaseClient.native.ts user-visible strings say 'recording' not 'credit'", () => {
    expect(userFacingCredit(path.join(root, "native/src/paywall/purchaseClient.native.ts"))).toEqual([]);
  });
});
