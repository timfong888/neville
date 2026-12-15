// AT-648-7: Privacy — no private manifestation data is ever exposed on the public page.
// Acceptance (N648): no private manifestations are ever public.
import { describe, expect, it } from "vitest";
import { REFERRAL_CODE_RE } from "@/lib/server/referralDb";

// resolveCodeForDisplay is the function used by /t/[slug]?ref=CODE to look up
// the display-safe context for a code. It must never return user identity fields.
// Import is intentionally from a module that does not exist yet — the test fails
// until the implementation is built.
//
// When implemented, this function accepts a code and returns ONLY:
//   { valid: true } | { valid: false }
// It never returns name, email, userId, or any profile field.
import { resolveCodeForDisplay } from "@/lib/server/referralPublic";

describe("AT-648-7: referral code format and privacy contract", () => {
  // Given:  the public page receives a ref= query parameter
  // When:   the code is validated and resolved
  // Then:   the resolved value contains no user-identity fields

  it("REFERRAL_CODE_RE only matches 10-char URL-safe strings", () => {
    expect(REFERRAL_CODE_RE.test("aB3dE6fG9h")).toBe(true);
    expect(REFERRAL_CODE_RE.test("aB3dE6fG9")).toBe(false);    // 9 chars
    expect(REFERRAL_CODE_RE.test("aB3dE6fG9h1")).toBe(false);  // 11 chars
    expect(REFERRAL_CODE_RE.test("aB3dE6fG9!")).toBe(false);   // disallowed char
    expect(REFERRAL_CODE_RE.test("../etc/pass")).toBe(false);  // path traversal attempt
  });

  // NOTE: change it.skip → it in the implementation PR (migration 007).
  it.skip("resolveCodeForDisplay returns a shape with no user identity fields", async () => {
    // The function signature guarantees no PII leaks at the type level.
    // A bad code returns { valid: false } — never a user record.
    const result = await resolveCodeForDisplay("aB3dE6fG9h");
    expect(result).not.toHaveProperty("name");
    expect(result).not.toHaveProperty("email");
    expect(result).not.toHaveProperty("userId");
    expect(result).not.toHaveProperty("profile");
    expect(result).toHaveProperty("valid");
  });
});
