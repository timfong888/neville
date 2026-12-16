// Public referral helpers (N648). Used by /t/[slug]?ref=CODE.
// These functions are safe for public page handlers — they never expose user identity.
import { REFERRAL_CODE_RE } from "@/lib/server/referralDb";

/**
 * Validates a referral code for display on the public teaching page.
 * Returns only { valid: boolean } — never name, email, userId, or any profile field.
 * Privacy invariant: a referral code is an opaque 10-char token.
 */
export async function resolveCodeForDisplay(code: string): Promise<{ valid: boolean }> {
  if (!REFERRAL_CODE_RE.test(code)) return { valid: false };
  return { valid: true };
}
