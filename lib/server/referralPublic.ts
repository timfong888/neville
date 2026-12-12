// Public-facing referral helpers (N648). Stub — implementation gated on spec review.
// Used by /t/[slug]?ref=CODE. Returns no user-identity fields.

export interface CodeResolution {
  valid: boolean;
}

/** Validates a referral code and returns whether it exists. Never returns user data. */
export async function resolveCodeForDisplay(_code: string): Promise<CodeResolution> {
  throw new Error("not implemented: resolveCodeForDisplay requires migration 007");
}
